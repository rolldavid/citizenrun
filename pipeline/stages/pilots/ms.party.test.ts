// Mississippi's party family (the county executive committees) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/ms/party.yaml, Miss. Code Ann. §§ 23-15-1053 and 23-15-1054 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { msRules } from '@citizenrun/rules/states/ms';
import { msPartyPart } from '@citizenrun/rules/states/ms/party';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ms', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ms');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ms', 'party');

/** The two parties of the Secretary of State's 2023 statewide primary sample ballots. */
const PARTIES = ['democratic', 'republican'] as const;
/** Hinds County and Issaquena County, the two counties of the saved capture. */
const COUNTIES = [
  ['28049', 'Hinds County'],
  ['28055', 'Issaquena County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Mississippi part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('ms_party_');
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
    state: 'MS',
    holidays: (year) => ({ state: 'MS', year, holidays: federalHolidays(year) }),
    parts: [msPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ms-party-'));
  const templatePath = join(scratch, 'ms.yaml');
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

describe('Mississippi party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MS' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MS',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...msPartyPart.schedules, ...msPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ms_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // § 23-15-1053: the party's State Executive Committee determines how its county executive
    // committees are selected; no section puts a seat on a public ballot.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('Miss. Code Ann. § 23-15-1053');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('Miss. Code Ann. § 23-15-1053');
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
        'ms_party_county_executive',
        'ms_party_no_filing',
      ],
    ]);
    // § 23-15-1054(3): a person convicted of a felony is barred from serving.
    const [office] = committee.offices;
    // § 23-15-1054(1): a temporary committee's members are qualified electors of the county and of
    // the party's political faith.
    expect(office?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['other', 'Miss. Code Ann. § 23-15-1054(3)'],
      ['registered_voter', 'Miss. Code Ann. § 23-15-1054(1)'],
      ['party_member', 'Miss. Code Ann. § 23-15-1054(1)'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order.
    expect(parties).toEqual([
      ['party:MS:28049:democratic', 'Hinds County Democratic Party'],
      ['party:MS:28049:republican', 'Hinds County Republican Party'],
      ['party:MS:28055:democratic', 'Issaquena County Democratic Party'],
      ['party:MS:28055:republican', 'Issaquena County Republican Party'],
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
      (d) => d.source_key === 'county_approx:party:MS:28049:democratic',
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
        for (const office of officesOf(run, `party:MS:${geoid}:${party}`)) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            'Miss. Code Ann. § 23-15-1053',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

/** H.B. 467 (2017), the Legislature's print of §§ 23-15-1053 and 23-15-1054 as last amended. */
const URL_HB_467 =
  'https://billstatus.ls.state.ms.us/documents/2017/html/HB/0400-0499/HB0467SG.htm';
const QUOTE_1054_1 =
  "select qualified electors of that county and of that party's political faith to serve on a temporary county executive committee until members of a county executive committee are elected at the next regular election for executive committees.";
/** S.B. 2394 (2019), the Legislature's unmarked print of § 23-15-263(2). */
const URL_SB_2394 =
  'https://billstatus.ls.state.ms.us/documents/2019/html/SB/2300-2399/SB2394IN.htm';
const QUOTE_263_2 =
  'A member of a county executive committee shall be automatically disqualified to serve on the county executive committee, and shall be considered to have resigned therefrom, upon his qualification as a candidate for any elective office. The provisions of this subsection shall not apply to a member of a county executive committee who qualifies as a candidate for a municipal elective office.';
/** The Secretary of State's pamphlet setting out § 23-15-1054(3). */
const URL_PAMPHLET =
  'https://www.sos.ms.gov/content/documents/Elections/Political%20Party%20Pamphlet.pdf';
/** Miss. Const. art. 12, § 250, the state's common registered_voter rule. */
const URL_CONSTITUTION =
  'https://www.sos.ms.gov/sites/default/files/publications/Mississippi_Constitution.pdf';

describe('Mississippi statute pass, party', () => {
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'MS',
      officeTypeIds,
      powerIds,
      rules: msRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: msRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([
      'county-executive-committee-member',
    ]);
    const [entry] = merged.party_committee.offices;
    // The code fixes no term and no term start for a committee member (§§ 23-15-1053, 23-15-1054).
    expect(entry?.term_start).toBeNull();
    expect(entry?.term_years).toBeNull();
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();
    expect(
      entry?.eligibility.map((row) => [row.kind, row.value, row.source_url, row.citation]),
    ).toEqual([
      [
        'other',
        'not convicted of a felony in a court of Mississippi, another state or the United States',
        URL_PAMPHLET,
        'Miss. Code Ann. § 23-15-1054(3)',
      ],
      [
        'registered_voter',
        'a qualified elector of the county, for a member of a temporary county executive committee',
        URL_HB_467,
        'Miss. Code Ann. § 23-15-1054(1)',
      ],
      [
        'party_member',
        "of the party's political faith, for a member of a temporary county executive committee",
        URL_HB_467,
        'Miss. Code Ann. § 23-15-1054(1)',
      ],
    ]);
    expect(entry?.eligibility[1]?.quote).toBe(QUOTE_1054_1);
    expect(entry?.eligibility[2]?.quote).toBe(QUOTE_1054_1);
    expect(entry?.job_restrictions).toEqual([
      {
        kind: 'resign_to_run',
        value:
          'qualifying as a candidate for any elective office other than a municipal office disqualifies a member, who is considered to have resigned',
        source_url: URL_SB_2394,
        quote: QUOTE_263_2,
        citation: 'Miss. Code Ann. § 23-15-263(2)',
      },
    ]);

    // The state's common registered_voter row (the Constitution's) gives way to the entry's own.
    expect(merged.eligibility_common.map((row) => [row.kind, row.source_url])).toContainEqual([
      'registered_voter',
      URL_CONSTITUTION,
    ]);
    const rows = [...(entry?.eligibility ?? []), ...(entry?.job_restrictions ?? [])];
    expect(rows).toHaveLength(4);
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(mergedRun, `party:MS:${geoid}:${party}`);
        expect(offices.map((o) => o.office_type_id)).toEqual(['party-committee']);
        const [office] = offices;
        const got = office?.eligibility ?? [];
        expect(got).toHaveLength(4);
        // The harness grounds nothing, so each row is one ungrounded source: low.
        for (const row of rows) {
          expect(got).toContainEqual({
            kind: row.kind,
            value: row.value,
            quote: row.quote,
            source_url: row.source_url,
            confidence: 'low',
          });
        }
        expect(got.some((row) => row.source_url === URL_CONSTITUTION)).toBe(false);
        expect(office?.party_selection).toBe('party_meeting');
        expect(electionsOf(mergedRun, office?.slug ?? '')).toEqual([]);
      }
    }
  });
});
