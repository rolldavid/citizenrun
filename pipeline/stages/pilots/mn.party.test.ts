// Minnesota's party family (the precinct caucus offices) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/mn/party.yaml, Minn. Stat. 202A.14 and 202A.16 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mnRules } from '@citizenrun/rules/states/mn';
import { mnPartyPart } from '@citizenrun/rules/states/mn/party';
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

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'party');

/** The two major parties of the Secretary of State's 2026 political parties calendar. */
const PARTIES = ['democratic_farmer_labor', 'republican'] as const;
/** Hennepin County and Lake of the Woods County, the two counties of the saved capture. */
const COUNTIES = [
  ['27053', 'Hennepin County'],
  ['27077', 'Lake of the Woods County'],
] as const;
const PARTY_KEYS = ['convention-delegate', 'precinct-chair'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Minnesota part of this family exports: a stand-in part gives them no contest and no track, so the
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
  const own = (id: string) => id.startsWith('mn_party_');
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
    state: 'MN',
    holidays: (year) => ({ state: 'MN', year, holidays: federalHolidays(year) }),
    parts: [mnPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'mn-party-'));
  const templatePath = join(scratch, 'mn.yaml');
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

describe('Minnesota party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MN' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...mnPartyPart.schedules, ...mnPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('mn_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 202A.14: a caucus for every precinct, which elects a chair, the officers party rules provide
    // and the delegates to the county or district conventions.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('Minn. Stat. 202A.14, subd. 2(g) to (k)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('Minn. Stat. 202A.14, subd. 2(g)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.placeholder,
      ]),
    ).toEqual([
      ['precinct-chair', 'party-precinct-committee', 1, undefined],
      ['convention-delegate', 'party-precinct-committee', null, true],
    ]);
    for (const office of committee.offices) {
      expect(office.schedule).toBe('mn_party_precinct_caucus');
      expect(office.track_set).toBe('mn_party_no_filing');
      expect(office.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['other', 'Minn. Stat. 202A.16, subd. 4'],
      ]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key (the key's words, so the Democratic-Farmer-Labor Party loses its hyphens).
    expect(parties).toEqual([
      ['party:MN:27053:democratic_farmer_labor', 'Hennepin County Democratic Farmer Labor Party'],
      ['party:MN:27053:republican', 'Hennepin County Republican Party'],
      [
        'party:MN:27077:democratic_farmer_labor',
        'Lake of the Woods County Democratic Farmer Labor Party',
      ],
      ['party:MN:27077:republican', 'Lake of the Woods County Republican Party'],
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
      // The chair, one seat (202A.14, subd. 2(g)); the delegates, whose number the party's call
      // states, as one seat.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} Delegate to the County or District Convention`,
          'party-precinct-committee',
          1,
          null,
          'caucus',
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} Precinct Chair`,
          'party-precinct-committee',
          1,
          null,
          'caucus',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:MN:27053:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
  });

  it('caucus parties get no election', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        for (const office of officesOf(run, `party:MN:${geoid}:${party}`)) {
          expect(office.party_selection).toBe('caucus');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            'Minn. Stat. 202A.14, subd. 2(g) to (k)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/mn, expanded with the state's
// module over the family's saved Hennepin and Lake of the Woods counties. Chapter 202A fixes no day
// on which a precinct officer's or a delegate's term begins, and since Laws 2023, chapter 62,
// article 4, section 138 its only rule on who may take part is 202A.16, subd. 4. The harness counts
// every quote as unchecked, so each eligibility row is low.
describe('Minnesota statute pass, party', () => {
  const SECTION_202A_16 = 'https://www.revisor.mn.gov/statutes/cite/202A.16';
  const ONE_CAUCUS = {
    kind: 'other',
    value: "takes part in no other party's caucuses in the same year",
    source_url: SECTION_202A_16,
    quote: "No person may vote or participate at more than one party's caucuses in any one year.",
    citation: 'Minn. Stat. 202A.16, subd. 4',
  };
  let merged: PilotRun;
  let mergedScratch: string;

  beforeAll(async () => {
    mergedScratch = await mkdtemp(join(tmpdir(), 'mn-party-statute-'));
    const templatePath = join(mergedScratch, 'mn.yaml');
    await writeFile(
      templatePath,
      await readTemplateFile(join(repoRoot(), 'data', 'templates', 'mn')),
    );
    merged = await runPilotExpansion({
      templatePath,
      rules: mnRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  afterAll(async () => {
    await rm(mergedScratch, { recursive: true, force: true });
  });

  it('party offices carry their statute fields', () => {
    const offices = merged.template.template.party_committee.offices;
    expect(offices.map((o) => o.key)).toEqual(['precinct-chair', 'convention-delegate']);
    for (const office of offices) {
      expect(office.eligibility, office.key).toEqual([ONE_CAUCUS]);
      expect(office.job_restrictions, office.key).toEqual([]);
      expect(office.term_start, office.key).toBeNull();
      expect(office.term_years, office.key).toBeNull();
    }
    // The merged template carries the fragment's block unchanged.
    expect(asWritten(merged.template.template.party_committee)).toEqual(
      asWritten(fragment.template.party_committee),
    );

    const own = {
      kind: ONE_CAUCUS.kind,
      value: ONE_CAUCUS.value,
      quote: ONE_CAUCUS.quote,
      source_url: ONE_CAUCUS.source_url,
      confidence: 'low',
    };
    let seen = 0;
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const key = `party:MN:${geoid}:${party}`;
        const partyOffices = officesOf(merged, key);
        expect(
          partyOffices.map((o) => o.office_type_id),
          key,
        ).toEqual(['party-precinct-committee', 'party-precinct-committee']);
        for (const office of partyOffices) {
          // The entry's own row reaches every office of the family; no section of chapter 202A
          // gives a party office an age, a residence or a voter rule.
          expect(
            (office.eligibility ?? []).filter((e) => e.source_url === SECTION_202A_16),
            office.title,
          ).toEqual([own]);
          expect(office.term_years, office.title).toBeNull();
          seen += 1;
        }
      }
    }
    expect(seen).toBe(8);
  });
});
