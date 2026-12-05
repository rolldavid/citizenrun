// Utah's party family (the county parties' convention delegates and officers) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/ut/party.yaml, Utah Code 20A-1-102, 20A-8-101 and 20A-8-401 and the family's
// rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utPartyPart } from '@citizenrun/rules/states/ut/party';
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

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'party');

/** The major parties of D-318's fallback, as the fragment lists them. */
const PARTIES = ['democratic', 'republican'] as const;
/** Daggett County and Salt Lake County, the two counties of the saved capture. */
const COUNTIES = [
  ['49009', 'Daggett County'],
  ['49035', 'Salt Lake County'],
] as const;
const PARTY_KEYS = ['convention-delegate', 'county-party-officer'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Utah
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('ut_party_');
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
    state: 'UT',
    holidays: (year) => ({ state: 'UT', year, holidays: federalHolidays(year) }),
    parts: [utPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ut-party-'));
  const templatePath = join(scratch, 'ut.yaml');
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

describe('Utah party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'UT' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'UT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...utPartyPart.schedules, ...utPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ut_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 20A-1-102(14): the party convention selects party officers and delegates; 20A-8-401(2): each
    // party's constitution or bylaws describe its officers and committees and how they are selected.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('Utah Code 20A-1-102(14)');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('Utah Code 20A-8-401(2)(a)(i)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count,
        o.term_years,
        o.placeholder,
      ]),
    ).toEqual([
      ['convention-delegate', 'party-precinct-committee', null, null, true],
      ['county-party-officer', 'party-committee', null, null, true],
    ]);
    for (const office of committee.offices) {
      expect(office.schedule).toBe('ut_party_convention');
      expect(office.track_set).toBe('ut_party_no_filing');
      expect(office.partisan?.citation).toBe('Utah Code 20A-8-101(2)');
    }
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [['other', 'Utah Code 20A-8-401(2)(a)(iii)']],
      [['other', 'Utah Code 20A-8-401(2)(a)(i)']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key.
    expect(parties).toEqual([
      ['party:UT:49009:democratic', 'Daggett County Democratic Party'],
      ['party:UT:49009:republican', 'Daggett County Republican Party'],
      ['party:UT:49035:democratic', 'Salt Lake County Democratic Party'],
      ['party:UT:49035:republican', 'Salt Lake County Republican Party'],
    ]);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      // The delegates and the officers, whose numbers each party's bylaws set, each as one seat.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} Delegate to the County or State Convention`,
          'party-precinct-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} Officer`,
          'party-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:UT:49035:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
  });

  it('party meeting offices get no election', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(run, `party:UT:${geoid}:${party}`);
        expect(offices).toHaveLength(2);
        for (const office of offices) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            'Utah Code 20A-1-102(14)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});
