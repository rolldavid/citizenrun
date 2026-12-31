// Maine's party family (the municipal and county committees) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/me/party.yaml, 21-A M.R.S. §1, §311, §315 and §321 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { mePartyPart } from '@citizenrun/rules/states/me/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'party');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'me');

/** The four parties the 2026 Candidate's Guide to Ballot Access names as qualified, in its order. */
const PARTIES = [
  ['democratic', 'Democratic'],
  ['green_independent', 'Green Independent'],
  ['libertarian', 'Libertarian'],
  ['republican', 'Republican'],
] as const;
/** Cumberland County and Piscataquis County, the two counties of the saved capture. */
const COUNTIES = [
  ['23005', 'Cumberland County'],
  ['23021', 'Piscataquis County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Maine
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
  const own = (id: string) => id.startsWith('me_party_');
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
    state: 'ME',
    holidays: (year) => ({ state: 'ME', year, holidays: federalHolidays(year) }),
    parts: [mePartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'me-party-'));
  const templatePath = join(scratch, 'me.yaml');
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

describe('Maine party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'ME' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'ME',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...mePartyPart.schedules, ...mePartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('me_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // §311(5): the municipal committee is elected at a caucus; §315: its method and terms are the
    // party members'; the schema has no municipal unit, so `district` stands for it.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('21-A M.R.S. §311(5)');
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('21-A M.R.S. §315');
    expect(committee.seats_rule.quote).toBe(
      'The members of a party within a municipality shall determine the method of election, the terms of office and the duties of their political committees.',
    );
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(committee.offices.map((o) => [o.key, o.office_type, o.placeholder])).toEqual([
      ['municipal-committee-member', 'party-precinct-committee', true],
      ['county-committee-member', 'party-committee', true],
    ]);
    for (const entry of committee.offices) {
      expect(entry.seats.count).toBeNull();
      expect(entry.term_years).toBeNull();
      expect(entry.schedule).toBe('me_party_no_public_election');
      expect(entry.track_set).toBe('me_party_no_filing');
    }
    expect(committee.offices[1]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['other', '21-A M.R.S. §321(2)(F)'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // The output is in key order: one jurisdiction per county of the capture plus state party units.
    const expected = [
      ...COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:ME:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
      ...PARTIES.map(([key, label]) => [`party:ME:state:${key}`, `Maine ${label} Party`]),
    ].sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
    expect(parties).toEqual(expected);
    for (const [key, name] of parties.filter(([k]) => !(k ?? '').includes(':state:'))) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
        ])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      // A municipal and a county committee office per county party, each one seat: the sizes are
      // the party members' and the convention's (§315, §321(2)(D)).
      expect(offices, key).toEqual([
        [
          `${name ?? ''} County Committee Member`,
          'party-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} Municipal Committee Member`,
          'party-precinct-committee',
          1,
          null,
          null,
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:ME:23005:democratic',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    expect(district?.jurisdiction_key).toBe('party:ME:23005:democratic');
  });

  it('party offices get no election, and only the convention is said to fill a seat', () => {
    for (const [geoid] of COUNTIES) {
      for (const [key] of PARTIES) {
        const offices = officesOf(run, `party:ME:${geoid}:${key}`);
        expect(offices).toHaveLength(2);
        for (const office of offices) {
          // §321(2)(F): the state convention elects the county committee. The method of a municipal
          // committee's election is its members' to determine (§315).
          const elected = office.office_type_id === 'party-committee';
          expect(office.party_selection).toBe(elected ? 'party_meeting' : null);
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            elected ? '21-A M.R.S. §321(2)(F)' : undefined,
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('Maine statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Cumberland and Piscataquis.
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'me') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: meRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The eligibility rows of an office that cite the party chapter of Title 21-A (§§311 to 322). */
  function partyChapterRows(slug: string, key: string) {
    const office = officesOf(merged, key).find((o) => o.slug === slug);
    return (office?.eligibility ?? []).filter((row) =>
      /^https:\/\/legislature\.maine\.gov\/statutes\/21-A\/title21-Asec3[12]\d\.html$/.test(
        row.source_url ?? '',
      ),
    );
  }

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(committee);
    // O-D: Title 21-A fixes no term start for either committee: §315 leaves the municipal
    // committee's terms to the party's members and §322(3) the county committee's to its bylaws.
    const normalised = merged.template.template.party_committee;
    expect(normalised.offices.map((o) => [o.key, o.term_start, o.term_years])).toEqual([
      ['municipal-committee-member', null, null],
      ['county-committee-member', null, null],
    ]);
    // The code states no qualification for a municipal committee member, and one for a county
    // committee member: nomination at a municipal caucus in the county (§321(2)(F)).
    const county = {
      kind: 'other',
      value:
        'nominated at a municipal caucus held in the county, unless party rules provide for election directly by the municipalities',
      quote:
        'Elect a county committee for each county from persons nominated at municipal caucuses held in the county, unless party rules provide for county committee members to be elected directly by their respective municipalities.',
      source_url: 'https://legislature.maine.gov/statutes/21-A/title21-Asec321.html',
      // The harness grounds nothing, so a template quote is low here (PIPE-templates step 5).
      confidence: 'low',
    };
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const key = `party:ME:${geoid}:${party}`;
        const offices = officesOf(merged, key);
        expect(offices.map((o) => o.office_type_id).sort(), key).toEqual([
          'party-committee',
          'party-precinct-committee',
        ]);
        for (const office of offices) {
          const rows = partyChapterRows(office.slug, key);
          expect(rows, `${key} ${office.office_type_id}`).toEqual(
            office.office_type_id === 'party-committee' ? [county] : [],
          );
        }
      }
    }
  });
});
