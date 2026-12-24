// Kentucky's party family (the county executive committees) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/ky/party.yaml, KRS 118.015(1), 117.035 and 117.045(2) and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { kyRules } from '@citizenrun/rules/states/ky';
import { kyPartyPart } from '@citizenrun/rules/states/ky/party';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ky');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'party');

/** The two parties whose county executive committees the State Board's 2026 calendar names. */
const PARTIES = ['democratic', 'republican'] as const;
/** Jefferson County (Louisville Metro) and Robertson County, the two counties of the saved capture. */
const COUNTIES = [
  ['21111', 'Jefferson County'],
  ['21201', 'Robertson County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Kentucky part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('ky_party_');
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
    state: 'KY',
    holidays: (year) => ({ state: 'KY', year, holidays: federalHolidays(year) }),
    parts: [kyPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ky-party-'));
  const templatePath = join(scratch, 'ky.yaml');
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

describe('Kentucky party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'KY' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'KY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...kyPartyPart.schedules, ...kyPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ky_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // KRS 118.015(1): a party is governed by its own constituted authority; no section puts a party
    // office on a public ballot, and the code names each party's county executive committee.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('KRS 118.015(1)');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('KRS 117.035(2)(a)3.');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count,
        o.term_years,
        o.placeholder,
        o.schedule,
        o.track_set,
      ]),
    ).toEqual([
      [
        'county-executive-committee-member',
        'party-committee',
        null,
        null,
        true,
        'ky_party_county_executive',
        'ky_party_no_filing',
      ],
    ]);
    // The code states no qualification of its own for a committee member.
    const [office] = committee.offices;
    expect(office?.eligibility).toEqual([]);
    expect(office?.partisan?.citation).toBe('KRS 117.045(2)');
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order.
    expect(parties).toEqual([
      ['party:KY:21111:democratic', 'Jefferson County Democratic Party'],
      ['party:KY:21111:republican', 'Jefferson County Republican Party'],
      ['party:KY:21201:democratic', 'Robertson County Democratic Party'],
      ['party:KY:21201:republican', 'Robertson County Republican Party'],
    ]);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '').map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
      ]);
      // The committee, whose number of members the party sets, as one seat.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} Executive Committee Member`,
          'party-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:KY:21111:democratic',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))]).toEqual([
      'county-executive-committee-member',
    ]);
  });

  it('party-meeting committees get no election', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        for (const office of officesOf(run, `party:KY:${geoid}:${party}`)) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe('KRS 118.015(1)');
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('Kentucky statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Jefferson and Robertson.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'KY',
      officeTypeIds,
      powerIds,
      rules: kyRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: kyRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    const [written] = committee.offices;
    // Written explicitly: no section of KRS chapters 117 and 118 fixes when a member's term begins.
    expect(written && 'term_start' in written).toBe(true);
    expect(written?.term_start).toBeNull();

    const [entry] = merged.party_committee.offices;
    expect(entry?.key).toBe('county-executive-committee-member');
    expect(entry?.term_start).toBeNull();
    expect(entry?.term_years).toBeNull();
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();
    // The code states no qualification for a committee member, so the entry adds no row, and the
    // state has no common row to give it.
    expect(entry?.eligibility).toEqual([]);
    expect(entry?.job_restrictions).toEqual([]);
    expect(merged.eligibility_common).toEqual([]);

    for (const [geoid, name] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(mergedRun, `party:KY:${geoid}:${party}`);
        expect(
          offices.map((o) => [o.office_type_id, o.term_years, o.party_selection, o.eligibility]),
        ).toEqual([['party-committee', null, 'party_meeting', null]]);
        const [office] = offices;
        expect(office?.title.startsWith(name)).toBe(true);
        expect(electionsOf(mergedRun, office?.slug ?? '')).toEqual([]);
      }
    }
  });
});
