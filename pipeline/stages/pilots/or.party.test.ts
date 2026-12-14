// Oregon's party family (the precinct committeepersons of each party) checked as its own fragment,
// before the state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/or/party.yaml, ORS 248.015, 248.019, 249.037, 249.170 and 254.056 and the family's
// part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { orPartyPart } from '@citizenrun/rules/states/or/party';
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

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'party');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'party.yaml');
const CHAPTER_248 = 'https://www.oregonlegislature.gov/bills_laws/ors/ors248.html';
const KEY = 'precinct-committeeperson';
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
// Malheur County (partly in the Mountain zone) and Multnomah County, the most populous.
const COUNTIES = [
  ['41045', 'Malheur County'],
  ['41051', 'Multnomah County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Oregon
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates with the family's part.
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
  const own = (id: string) => id.startsWith('or_party_');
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
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'OR',
    holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
    parts: [orPartyPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'or-party-'));
  const templatePath = join(tmp, 'or.yaml');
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
  await rm(tmp, { recursive: true, force: true });
});

describe('Oregon party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'OR' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'OR',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...orPartyPart.schedules, ...orPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('or_party_')).toBe(true);
    }
  });

  it('party committees follow the code: one or more seats per precinct', () => {
    // 248.015(1): a precinct committeeperson for every 250 electors registered in the precinct, and
    // not less than two, elected by each major party at the primary (D-318).
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('ORS 248.015(1)');
    expect(committee.selection.source_url).toBe(CHAPTER_248);
    expect(committee.seats_rule.value).toMatch(/^one or more seats per precinct/);
    expect(committee.seats_rule.quote).toContain(
      'a precinct committeeperson for every 250 electors, or major fraction thereof',
    );
    expect(committee.seats_rule.quote).toContain('not less than two committeepersons');
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('ORS 248.015(6)');
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.seats.arrangement,
        o.seats.count,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.partisan?.value ?? null,
        o.pay,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        '{jurisdiction} Precinct Committeeperson',
        'at_large',
        // The count needs each precinct's registration: never computed (D-318).
        null,
        2,
        'or_party_primary',
        'or_party_precinct_committee',
        true,
        null,
        true,
      ],
    ]);
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['party_member', 'ORS 248.015(2)'],
      ['registered_voter', 'ORS 248.015(2)'],
      ['min_age', 'ORS 248.017(1)'],
      ['other', 'ORS 248.015(1)'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per county and listed party (PIPE-expand step 6), each with one office
    // standing for the party's precinct committeepersons of the county, its seat count left to each
    // precinct's registration (the placeholder flag), chosen on the primary ballot.
    for (const [geoid, county] of COUNTIES) {
      for (const [party, name] of PARTIES) {
        const key = `party:OR:${geoid}:${party}`;
        expect(
          officesOf(run, key).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.placeholder,
            o.term_years,
            o.party_selection,
            o.district_key,
          ]),
          key,
        ).toEqual([
          [
            `${county} ${name} Party Precinct Committeeperson`,
            'party-precinct-committee',
            1,
            true,
            2,
            'primary_ballot',
            `county_approx:${key}`,
          ],
        ]);
      }
    }
    expect(
      run.expand.offices.filter((o) => o.office_type_id === 'party-precinct-committee'),
    ).toHaveLength(4);
  });

  it('precinct committee persons per county and party at the primary, with their filing tracks', () => {
    // The window runs from 2025-11-04 to 2029-12-08: the primaries of 19 May 2026 and 16 May 2028
    // (254.056(2)), each the office's own party's. The declaration from the 250th to 5 p.m. on the
    // 70th day before (249.037(3), 246.021(1)); the write-in declaration by 8 p.m. on election day
    // (248.019(1)).
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:OR:${geoid}:${party}`);
        if (office === undefined) {
          throw new Error(`no ${geoid} ${party} office`);
        }
        expect(
          electionsOf(run, office.slug).map((e) => [
            e.election_date,
            e.kind,
            e.party,
            ...tracksOf(run, e.source_key).map((t) => [
              t.track,
              t.opens_on,
              t.closes_on,
              t.closes_time,
            ]),
          ]),
        ).toEqual([
          [
            '2026-05-19',
            'primary',
            party,
            ['party_primary', '2025-09-11', '2026-03-10', '17:00'],
            ['write_in', null, '2026-05-19', '20:00'],
          ],
          [
            '2028-05-16',
            'primary',
            party,
            ['party_primary', '2027-09-09', '2028-03-07', '17:00'],
            ['write_in', null, '2028-05-16', '20:00'],
          ],
        ]);
      }
    }
  });
});
