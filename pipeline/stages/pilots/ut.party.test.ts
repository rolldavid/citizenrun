// Utah's party family (the county parties' convention delegates and officers) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/ut/party.yaml, Utah Code 20A-1-102, 20A-8-101 and 20A-8-401 and the family's
// rules part. The statute pass's block reads the merged folder with the registered module (D-942,
// D-950).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utRules } from '@citizenrun/rules/states/ut';
import { utPartyPart } from '@citizenrun/rules/states/ut/party';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ut');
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

/** Utah Code 20A-8-401(2)(a): each party's constitution or bylaws set its officers' terms and qualifications. */
const URL_20A_8_401 =
  'https://le.utah.gov/xcode/Title20A/Chapter8/C20A-8-S401_2025050720250507.html';
/** The declaration of candidacy's citizenship rule (20A-9-201(1)(a)), the state's common `other` row. */
const URL_20A_9_201 =
  'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S201_2026050620260506.html';

describe('Utah statute pass, party', () => {
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'UT',
      officeTypeIds,
      powerIds,
      rules: utRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: utRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's party block.
    expect(merged.party_committee.selection).toEqual(committee.selection);
    expect(merged.party_committee.seats_rule).toEqual(committee.seats_rule);
    const entries = merged.party_committee.offices;
    expect(entries.map((o) => o.key)).toEqual(PARTY_KEYS);

    // The Election Code leaves each party office's term to the party's bylaws (20A-8-401(2)(a)(i)):
    // no term and no term start, in the template and in the template output.
    for (const [index, entry] of entries.entries()) {
      expect(entry.term_start, entry.key).toBeNull();
      expect(entry.term_years, entry.key).toBeNull();
      expect(mergedRun.template.template.party_committee.offices[index]?.term_start).toBeNull();
    }

    // The qualifications are the bylaws' too: one `other` row each, as the wave wrote it.
    expect(
      entries.map((o) => o.eligibility.map((row) => [row.kind, row.source_url, row.citation])),
    ).toEqual([
      [['other', URL_20A_8_401, 'Utah Code 20A-8-401(2)(a)(iii)']],
      [['other', URL_20A_8_401, 'Utah Code 20A-8-401(2)(a)(i)']],
    ]);
    expect(entries.map((o) => o.eligibility[0]?.quote)).toEqual([
      '(iii) a description of the requirements for participation in party processes;',
      '(i) a description of the position, selection process, qualifications, duties, and terms of each party officer and committees defined by constitution and bylaws;',
    ]);
    expect(entries.map((o) => o.job_restrictions)).toEqual([[], []]);

    // The state's common `other` row is the declaration of candidacy's, which no party office files.
    expect(
      merged.eligibility_common.filter((row) => row.kind === 'other').map((row) => row.source_url),
    ).toEqual([URL_20A_9_201]);

    // Every county party of the saved counties carries its entry's row in place of the common one;
    // a common row of another kind, where the state has one, comes from the common rules.
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(mergedRun, `party:UT:${geoid}:${party}`);
        expect(offices.map((o) => o.office_type_id).sort()).toEqual([
          'party-committee',
          'party-precinct-committee',
        ]);
        for (const office of offices) {
          const entry = entries.find((o) => o.office_type === office.office_type_id);
          const own = (entry?.eligibility ?? []).map((row) => ({
            kind: row.kind,
            value: row.value,
            quote: row.quote,
            source_url: row.source_url,
            // The harness grounds nothing, so one ungrounded source is low.
            confidence: 'low',
          }));
          expect(own).toHaveLength(1);
          const rows = office.eligibility ?? [];
          expect(rows.filter((row) => row.kind === 'other')).toEqual(own);
          expect(rows.some((row) => row.source_url === URL_20A_9_201)).toBe(false);
          for (const row of rows.filter((r) => r.kind !== 'other')) {
            expect(
              merged.eligibility_common.some(
                (common) => common.kind === row.kind && common.quote === row.quote,
              ),
            ).toBe(true);
          }
          expect(office.term_years).toBeNull();
          expect(office.party_selection).toBe('party_meeting');
          expect(electionsOf(mergedRun, office.slug)).toEqual([]);
        }
      }
    }
  });
});
