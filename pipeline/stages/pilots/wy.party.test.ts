// Wyoming's party family (the precinct committeemen and committeewomen of each major party)
// checked as its own fragment, before the state's folder has state.yaml, over the captured
// tiger:county districts of Laramie County (56021, the most populous) and Niobrara County (56027,
// the least), with the party part composed alone on the federal holiday list. Every expected value
// is written by hand from data/templates/wy/party.yaml, W.S. 22-2-104, 22-4-101, 22-5-208,
// 22-5-209 and 22-5-218 and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wyPartyPart } from '@citizenrun/rules/states/wy/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { appliesTo } from '../expand/offices.ts';
import { partyLabel } from '../expand/party.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wy', 'party');
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wy', 'party.yaml');
const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';
const PARTIES = [
  ['constitution', 'Constitution'],
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const COUNTIES = [
  ['56021', 'Laramie County'],
  ['56027', 'Niobrara County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Wyoming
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
  const own = (id: string) => id.startsWith('wy_party_');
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
    state: 'WY',
    holidays: (year) => ({ state: 'WY', year, holidays: federalHolidays(year) }),
    parts: [wyPartyPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'wy-party-'));
  const templatePath = join(tmp, 'wy.yaml');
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

describe('Wyoming party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'WY' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'WY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...wyPartyPart.schedules, ...wyPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('wy_party_')).toBe(true);
    }
  });

  it('party committees follow the code: one or more seats per precinct', () => {
    // 22-4-101(b): each major party's precinct committeemen and committeewomen are elected at the
    // biennial primary, one of each for every 250 votes for its candidate for Congress, and at least
    // one of each in a precinct (D-318).
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('W.S. 22-4-101(b)');
    expect(committee.selection.source_url).toBe(TITLE_22);
    expect(committee.seats_rule.value).toMatch(/^one or more seats per precinct/);
    expect(committee.seats_rule.quote).toContain(
      'for each two hundred fifty (250) votes or major fraction thereof',
    );
    expect(committee.seats_rule.quote).toContain(
      'no precinct shall be entitled to less than one (1) precinct committeeman',
    );
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('W.S. 22-4-101(e)');
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.seats.arrangement,
        o.seats.count,
        o.term_years?.value ?? null,
        o.term_start?.value ?? null,
        o.schedule,
        o.track_set,
        o.partisan?.citation ?? null,
        o.pay,
        o.placeholder ?? false,
      ]),
    ).toEqual(
      ['man', 'woman'].map((sex) => [
        `precinct-committee${sex}`,
        'party-precinct-committee',
        `{jurisdiction} Precinct Committee${sex}`,
        'at_large',
        // The count needs each precinct's vote for Congress: never computed (D-318).
        null,
        2,
        // 22-4-101(e): the first Monday in January of the year after the election.
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        'wy_party_primary',
        'wy_party_precinct_committee',
        'W.S. 22-5-218',
        null,
        true,
      ]),
    );
    for (const office of committee.offices) {
      expect(office.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['party_member', 'W.S. 22-4-101(b)'],
        ['registered_voter', 'W.S. 22-4-101(b)'],
        ['residency', 'W.S. 22-4-101(b)'],
      ]);
    }
  });

  it('party committees per county and party', () => {
    // One party jurisdiction per county and listed party (PIPE-expand step 6), each with one office
    // standing for the party's precinct committeemen of the county and one for its committeewomen,
    // their seat counts left to each precinct's vote (the placeholder flag), chosen on the primary
    // ballot.
    for (const [geoid, county] of COUNTIES) {
      for (const [party, name] of PARTIES) {
        const key = `party:WY:${geoid}:${party}`;
        expect(
          officesOf(run, key)
            .map((o) => [
              o.title,
              o.office_type_id,
              o.seats,
              o.placeholder,
              o.term_years,
              o.party_selection,
              o.district_key,
            ])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
          key,
        ).toEqual(
          ['Committeeman', 'Committeewoman'].map((office) => [
            `${county} ${name} Party Precinct ${office}`,
            'party-precinct-committee',
            1,
            true,
            2,
            'primary_ballot',
            `county_approx:${key}`,
          ]),
        );
      }
    }
    expect(
      run.expand.offices.filter((o) => o.office_type_id === 'party-precinct-committee'),
    ).toHaveLength(COUNTIES.length * PARTIES.length * 2);
  });

  it('elections follow the schedules: the primary in the window, with its filing track', () => {
    // The window runs from 2025-11-10 to 2029-12-14: the primaries of 18 August 2026 and 22 August
    // 2028 (22-2-104(b)), each the office's own party's, with the application 96 to 81 days before
    // each (22-5-209), no hour (LR-2).
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        for (const office of officesOf(run, `party:WY:${geoid}:${party}`)) {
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
            office.title,
          ).toEqual([
            ...(party === 'constitution'
              ? []
              : [
                  [
                    '2026-08-18',
                    'primary',
                    party,
                    ['party_primary', '2026-05-14', '2026-05-29', null],
                  ],
                ]),
            ['2028-08-22', 'primary', party, ['party_primary', '2028-05-18', '2028-06-02', null]],
          ]);
        }
      }
    }
  });

  it('every county gets its party offices', async () => {
    // The family's share of the full-state check: every tiger:county district of stage 1 (saved
    // with its name) has, for each listed party, a party jurisdiction that both entries apply to
    // (PIPE-expand step 6); none is left without an office.
    const counties = JSON.parse(await readFile(join(UNITS, 'county-districts.json'), 'utf8')) as {
      source_key: string;
      name: string;
      level: string;
    }[];
    expect(counties).toHaveLength(23);
    const uncovered: string[] = [];
    let offices = 0;
    for (const county of counties) {
      expect(county.source_key).toMatch(/^tiger:county:56\d{3}$/);
      for (const party of committee.parties) {
        const name = `${county.name} ${partyLabel(party)} Party`;
        const applying = committee.offices.filter((entry, j) =>
          appliesTo(entry, `party_committee.offices.${String(j)}`, name, null),
        );
        offices += applying.length;
        if (applying.length !== 2) {
          uncovered.push(name);
        }
      }
    }
    expect(uncovered).toEqual([]);
    expect(offices).toBe(23 * PARTIES.length * 2);
  });
});
