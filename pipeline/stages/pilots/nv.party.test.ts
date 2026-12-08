// Nevada's party family (the county parties' convention delegates and central committee members)
// checked as its own fragment, before the state's folder has state.yaml. Every expected value below
// is written by hand from data/templates/nv/party.yaml, NRS 293.033 and 293.168 and the family's
// rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nvPartyPart } from '@citizenrun/rules/states/nv/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv', 'party');

/** The two major parties of D-318's fallback, as the fragment lists them. */
const PARTIES = ['democratic', 'republican'] as const;
const LABELS: Readonly<Record<(typeof PARTIES)[number], string>> = {
  democratic: 'Democratic',
  republican: 'Republican',
};
/**
 * Clark County and Carson City, the two counties of the saved capture. Carson City is a consolidated
 * municipality with no county government in the listing; its party jurisdictions come from its TIGER
 * county all the same (D-673).
 */
const COUNTIES = [
  ['32003', 'Clark County'],
  ['32510', 'Carson City'],
] as const;
const PARTY_KEYS = ['convention-delegate', 'county-central-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Nevada
 * part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('nv_party_');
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
    state: 'NV',
    holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
    parts: [nvPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'nv-party-'));
  const templatePath = join(scratch, 'nv.yaml');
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

describe('Nevada party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'NV' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'NV',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...nvPartyPart.schedules, ...nvPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('nv_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // NRS 293.168(2): the precinct meeting is a meeting of the state or county central committee
    // held to elect delegates and alternates for a state or county convention; NRS 293.033: the
    // central committee is the county or the state authority of a major political party.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('NRS 293.168(2)');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('NRS 293.168(2)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to,
        o.seats.count,
        o.term_years,
        o.placeholder,
        o.schedule,
        o.track_set,
        o.partisan?.citation,
        o.eligibility,
        o.wikidata_position,
      ]),
    ).toEqual([
      [
        'convention-delegate',
        'party-precinct-committee',
        null,
        null,
        null,
        true,
        'nv_party_meeting',
        'nv_party_no_filing',
        'NRS 293.168(2)',
        [],
        null,
      ],
      [
        'county-central-committee-member',
        'party-committee',
        null,
        null,
        null,
        true,
        'nv_party_meeting',
        'nv_party_no_filing',
        'NRS 293.033',
        [],
        null,
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key (PIPE-expand step 6, D-673).
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map((party) => [`party:NV:${geoid}:${party}`, `${county} ${LABELS[party]} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const party of PARTIES) {
        const key = `party:NV:${geoid}:${party}`;
        const name = `${county} ${LABELS[party]} Party`;
        const offices = officesOf(run, key)
          .map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.placeholder,
            o.district_key,
          ])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
        // The central committee members and the delegates, whose numbers each party's rules set,
        // each as one seat that keeps its entry's placeholder flag (PIPE-expand step 2).
        expect(offices, key).toEqual([
          [
            `${name} Central Committee Member`,
            'party-committee',
            1,
            null,
            'party_meeting',
            true,
            `county_approx:${key}`,
          ],
          [
            `${name} Delegate to the County or State Convention`,
            'party-precinct-committee',
            1,
            null,
            'party_meeting',
            true,
            `county_approx:${key}`,
          ],
        ]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:NV:32510:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
    expect(partyOffices).toHaveLength(COUNTIES.length * PARTIES.length * PARTY_KEYS.length);
  });

  it('party committees per county and party', () => {
    // The brief's case: one party jurisdiction per TIGER county and party of the fragment, each
    // with the family's two offices, Carson City's included (D-318, D-673).
    const parties = run.expand.jurisdictions.filter((j) => j.kind === 'party');
    expect(parties).toHaveLength(COUNTIES.length * PARTIES.length);
    for (const j of parties) {
      expect(
        officesOf(run, j.source_key)
          .map((o) => o.office_type_id)
          .sort(),
      ).toEqual(['party-committee', 'party-precinct-committee']);
    }
  });

  it('party seats follow the code', () => {
    // The brief's case: selection is not primary_ballot, so the party offices carry
    // party_selection and have no election.
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(run, `party:NV:${geoid}:${party}`);
        expect(offices).toHaveLength(2);
        for (const office of offices) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe('NRS 293.168(2)');
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});
