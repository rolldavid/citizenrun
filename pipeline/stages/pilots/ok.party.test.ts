// Oklahoma's party family (the county chairs and county central committee members) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/ok/party.yaml, 26 O.S. §§ 2-111, 9-115 and 14-115.5 and the family's rules part.
// The statute pass block reads the merged folder with the registered module.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { okRules } from '@citizenrun/rules/states/ok';
import { okPartyPart } from '@citizenrun/rules/states/ok/party';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ok');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok', 'party');

/** The three parties the State Election Board's Political Parties page lists, as the fragment keys them. */
const PARTIES = [
  ['democratic', 'Democratic'],
  ['libertarian', 'Libertarian'],
  ['republican', 'Republican'],
] as const;
/** Cimarron County and Oklahoma County, the two counties of the saved capture, in key order. */
const COUNTIES = [
  ['40025', 'Cimarron County'],
  ['40109', 'Oklahoma County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Oklahoma part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('ok_party_');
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
    state: 'OK',
    holidays: (year) => ({ state: 'OK', year, holidays: federalHolidays(year) }),
    parts: [okPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ok-party-'));
  const templatePath = join(scratch, 'ok.yaml');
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

describe('Oklahoma party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'OK' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'OK',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...okPartyPart.schedules, ...okPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ok_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 26 O.S. § 2-111: a party may have no county central committee in a county, and no section
    // says how one is chosen or puts a party office on a public ballot.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('26 O.S. § 2-111');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('26 O.S. § 9-115');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.term_years,
        o.placeholder ?? false,
        o.schedule,
        o.track_set,
        o.partisan?.citation,
      ]),
    ).toEqual([
      [
        'county-central-committee-chair',
        'party-committee',
        1,
        null,
        false,
        'ok_party_county_central_committee',
        'ok_party_no_filing',
        '26 O.S. § 14-115.5(B)',
      ],
      [
        'county-central-committee-member',
        'party-committee',
        null,
        null,
        true,
        'ok_party_county_central_committee',
        'ok_party_no_filing',
        '26 O.S. § 2-111',
      ],
    ]);
    // The code states no qualification of its own for a chair or a committee member.
    for (const office of committee.offices) {
      expect(office.eligibility).toEqual([]);
      expect(office.job_restrictions).toEqual([]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order.
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:OK:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    expect(parties).toHaveLength(6);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.placeholder,
          o.party_selection,
          o.district_key,
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      // The chair, one seat by § 9-115, and the committee, whose number of members the party sets,
      // as one placeholder seat.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} Central Committee Member`,
          'party-committee',
          1,
          null,
          true,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} Chair`,
          'party-committee',
          1,
          null,
          false,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:OK:40109:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual([
      'county-central-committee-chair',
      'county-central-committee-member',
    ]);
    expect(partyOffices).toHaveLength(12);
  });

  it('the chair carries its cited seat count and the member entry none', () => {
    const offices = officesOf(run, 'party:OK:40109:democratic');
    const chair = offices.find((o) => o.title === 'Oklahoma County Democratic Party Chair');
    const member = offices.find(
      (o) => o.title === 'Oklahoma County Democratic Party Central Committee Member',
    );
    expect(chair?.field_meta['seats']?.rule_citation).toBe('26 O.S. § 9-115');
    expect(member?.field_meta['seats']).toBeUndefined();
  });

  it('party-meeting committees get no election', () => {
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        for (const office of officesOf(run, `party:OK:${geoid}:${party}`)) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe('26 O.S. § 2-111');
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('Oklahoma statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Cimarron and Oklahoma counties.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  /** The expansion's order of eligibility kinds (PIPE-expand step 2). */
  const KIND_ORDER = [
    'min_age',
    'residency',
    'registered_voter',
    'party_member',
    'outside_employment_ban',
    'resign_to_run',
    'other',
  ];

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'OK',
      officeTypeIds,
      powerIds,
      rules: okRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: okRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([
      'county-central-committee-chair',
      'county-central-committee-member',
    ]);

    // Written explicitly on both entries: no section of Title 26 fixes when a county chair's or a
    // committee member's term begins, and none states a term.
    for (const [index, written] of committee.offices.entries()) {
      expect('term_start' in written, written.key).toBe(true);
      expect(written.term_start, written.key).toBeNull();
      const entry = merged.party_committee.offices[index];
      expect(entry?.term_start, written.key).toBeNull();
      expect(entry?.term_years, written.key).toBeNull();
      expect(mergedRun.template.template.party_committee.offices[index]?.term_start).toBeNull();
      // Title 26 and the Constitution's article III state no qualification for either office, so
      // neither entry adds an eligibility row or a job restriction.
      expect(entry?.eligibility, written.key).toEqual([]);
      expect(entry?.job_restrictions, written.key).toEqual([]);
    }

    // With no row of its own, each party office of the saved counties carries the state's common
    // rows (the statewide family's `eligibility_common`) in kind order; the harness grounds nothing,
    // so each is low.
    const common = merged.eligibility_common
      .map((row, index) => ({ row, index, rank: KIND_ORDER.indexOf(row.kind) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ row }) => ({
        kind: row.kind,
        value: row.value,
        quote: row.quote,
        source_url: row.source_url,
        confidence: 'low',
      }));
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const key = `party:OK:${geoid}:${party}`;
        const offices = officesOf(mergedRun, key);
        expect(
          offices.map((o) => [o.title, o.office_type_id, o.term_years, o.party_selection]).sort(),
          key,
        ).toEqual([
          [
            `${county} ${label} Party Central Committee Member`,
            'party-committee',
            null,
            'party_meeting',
          ],
          [`${county} ${label} Party Chair`, 'party-committee', null, 'party_meeting'],
        ]);
        for (const office of offices) {
          expect(office.eligibility ?? [], office.title).toEqual(common);
          expect(electionsOf(mergedRun, office.slug)).toEqual([]);
        }
      }
    }
  });
});
