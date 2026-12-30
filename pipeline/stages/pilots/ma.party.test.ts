// Massachusetts's party family (each party's ward and town committee members) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/ma/party.yaml, M.G.L. c. 52, ss. 2 and 9 and c. 53, ss. 28, 46, 48 and 70D,
// and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { maRules } from '@citizenrun/rules/states/ma';
import { maPartyPart } from '@citizenrun/rules/states/ma/party';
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
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ma');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma', 'party');

/**
 * Barnstable County, one of the five counties with a county government in the listing, and
 * Middlesex County, whose county government was abolished: the two counties of the capture.
 */
const COUNTIES = [
  ['25001', 'Barnstable County'],
  ['25017', 'Middlesex County'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const KEY = 'ward-town-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Massachusetts part of this family exports: a stand-in part gives them no contest and no track, so
 * the merged fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('ma_party_');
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
    state: 'MA',
    holidays: (year) => ({ state: 'MA', year, holidays: federalHolidays(year) }),
    parts: [maPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ma-party-'));
  const templatePath = join(scratch, 'ma.yaml');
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

describe('Massachusetts party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MA' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...maPartyPart.schedules, ...maPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('ma_party_')).toBe(true);
    }
  });

  it('ward and town committees follow chapter 52', () => {
    // Each party elects a ward committee in every ward and a town committee in every town at the
    // presidential primaries (c. 52, s. 2), three to thirty-five members as each committee fixes
    // (c. 52, s. 9), for four years; no count is written for the county's party jurisdiction.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('M.G.L. c. 52, § 2');
    expect(committee.unit).toBe('ward');
    expect(committee.seats_rule.citation).toBe('M.G.L. c. 52, § 9');
    expect(committee.term_years?.value).toBe(4);
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to,
        o.seats.count?.value ?? null,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
        o.party_scope ?? 'county',
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        null,
        null,
        4,
        'ma_party_presidential_primary',
        'ma_party_ward_town_committee',
        true,
        'county',
      ],
      [
        'state-committee-member',
        'party-committee',
        null,
        2,
        4,
        'ma_party_presidential_primary',
        'ma_party_ward_town_committee',
        false,
        'sldu',
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['residency', 'M.G.L. c. 52, § 2'],
        ['party_member', 'M.G.L. c. 52, § 2'],
        [
          'registered_voter',
          'M.G.L. c. 52, § 2; Secretary of the Commonwealth, Election 2016 Ward and Town Committees',
        ],
      ],
      [],
    ]);
    // State committee members (c. 52, s. 1) are scoped per senatorial district (`tiger:sldu`).
    expect(committee.offices.some((o) => o.key === 'state-committee-member')).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    // party committees per county and party: one party jurisdiction per TIGER county and party,
    // Middlesex's included though it has no county government (PIPE-expand step 6).
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:MA:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:MA:${geoid}:${key}`;
        expect(
          officesOf(run, jurisdiction).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.district_key,
            o.placeholder,
          ]),
          jurisdiction,
        ).toEqual([
          [
            `${county} ${label} Party Ward and Town Committee Member`,
            'party-precinct-committee',
            1,
            4,
            'primary_ballot',
            `county_approx:${jurisdiction}`,
            true,
          ],
        ]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:MA:25017:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only, one per party jurisdiction.
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => [r.party, r.template_key]);
    expect(refs).toEqual([
      ['democratic', KEY],
      ['republican', KEY],
      ['democratic', KEY],
      ['republican', KEY],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-07 reaches back into 2025 and forward into 2029: the presidential
    // primary of 7 March 2028 (c. 53, s. 28: 1 March 2028 is a Wednesday, so the first Tuesday is
    // 7 March), in the primary of the office's own party. 2026 has no presidential primary.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:MA:${geoid}:${party}`);
        expect(
          electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
          `${geoid} ${party}`,
        ).toEqual([['2028-03-07', 'primary', party]]);
      }
    }
  });

  it('nomination papers go to the registrars, then to the Secretary', () => {
    // 2028: the third Tuesday in November 2027 is 16 November (2 November is the first), and the
    // registrars' day eleven days before it is Friday, 5 November 2027; five signatures.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:MA:${geoid}:${party}`);
        const rows = electionsOf(run, office?.slug ?? '').flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            t.track,
            t.opens_on,
            t.petition_due,
            t.closes_on,
            t.closes_time,
            t.where_to_file,
          ]),
        );
        expect(rows, `${geoid} ${party}`).toEqual([
          [
            'party_primary',
            null,
            '2027-11-05',
            '2027-11-16',
            '17:00',
            'the Secretary of the Commonwealth, Elections Division',
          ],
        ]);
      }
    }
  });
});

describe('Massachusetts statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Barnstable and Middlesex.
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'ma') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: maRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(committee);
    // O-D: the term runs from the thirtieth day after the presidential primary (c. 52, ss. 2 and
    // 4), a day no month-and-day rule states, so no term start is written.
    const normalised = merged.template.template.party_committee;
    expect(normalised.offices.map((o) => [o.key, o.term_start])).toEqual([
      [KEY, null],
      ['state-committee-member', null],
    ]);
    // The election code's qualifications of a ward or town committee member: residence in the
    // ward or town and party enrolment (c. 52, s. 2), and registration there (the Secretary's
    // brochure). The harness grounds nothing, so every template quote is low (PIPE-templates step 5).
    const s2 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter52/Section2';
    const expected = [
      {
        kind: 'residency',
        value:
          'lives in the ward or town; a member who moves out of it ceases to be a member at the end of that calendar year',
        quote:
          'If any member changes his residence from the ward or town in which he was elected during the said four years, he shall cease to be a member at the end of the calendar year during which said residence is changed.',
        source_url: s2,
        confidence: 'low',
      },
      {
        kind: 'registered_voter',
        value: 'a registered voter in the ward or town',
        quote:
          'Each candidate for ward or town committee must be a registered voter in that ward or town and enrolled in the party during the 90 days before the filing deadline for nomination papers with the Office of the Secretary of the Commonwealth, or a newly registered voter enrolled in that party.',
        source_url: 'https://www.eastlongmeadowma.gov/DocumentCenter/View/2576',
        confidence: 'low',
      },
      {
        kind: 'party_member',
        value:
          'enrolled in the party by the ninetieth day before the last day to file the papers with the state secretary, or newly registered and enrolled in the party, and not enrolled in another party during the preceding year',
        quote:
          'from among the members of the party who either have enrolled on or before the ninetieth day prior to the last day for filing nomination papers for such committees with the state secretary, or are newly registered voters in their city or town enrolled in that political party and have not been enrolled in another political party during the year preceding such last day for filing nomination papers.',
        source_url: s2,
        confidence: 'low',
      },
    ];
    // Only the kinds the entry sets: a state-wide common rule of another kind may join the list.
    const own = new Set(expected.map((e) => e.kind));
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const jurisdiction = `party:MA:${geoid}:${party}`;
        const offices = officesOf(merged, jurisdiction);
        expect(
          offices.map((o) => [o.office_type_id, o.term_years]),
          jurisdiction,
        ).toEqual([['party-precinct-committee', 4]]);
        expect(
          (offices[0]?.eligibility ?? []).filter((e) => own.has(e.kind)),
          jurisdiction,
        ).toEqual(expected);
      }
    }
  });
});
