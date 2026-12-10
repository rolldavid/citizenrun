// South Dakota's party family (the precinct committeemen and committeewomen, and the delegates to
// the state convention) checked as its own fragment, before the state's folder has state.yaml. Every
// expected value below is written by hand from data/templates/sd/party.yaml, SDCL 12-2-1, 12-5-2,
// 12-5-4, 12-5-13, 12-6-4 and 12-6-6 and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { sdPartyPart } from '@citizenrun/rules/states/sd/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'party');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'sd');

/** Minnehaha County and Pennington County, the two counties of the saved capture. */
const COUNTIES = [
  ['46099', 'Minnehaha County'],
  ['46103', 'Pennington County'],
] as const;
/** The fragment's two entries: the committee seats (two per precinct) and the convention delegates. */
const COMMITTEE_KEY = 'precinct-committee-member';
const DELEGATE_KEY = 'state-convention-delegate';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no South
 * Dakota part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('sd_party_');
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
    state: 'SD',
    holidays: (year) => ({ state: 'SD', year, holidays: federalHolidays(year) }),
    parts: [sdPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'sd-party-'));
  const templatePath = join(scratch, 'sd.yaml');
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

describe('South Dakota party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'SD' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'SD',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...sdPartyPart.schedules, ...sdPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('sd_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 12-5-2: each party may elect its precinct committee members at the primary (contract gap 3's
    // default: the primary ballot, with the parties an official publication shows doing so).
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('SDCL 12-5-2');
    expect(committee.seats_rule.quote).toContain("in the party's constitution or bylaws");
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.parties).toEqual(['republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.term_years?.value ?? null,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [COMMITTEE_KEY, 'party-precinct-committee', 2, 2, 'sd_party_precinct_committee', false],
      [DELEGATE_KEY, 'party-precinct-committee', null, null, 'sd_party_convention_delegate', true],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['residency', 'SDCL 12-5-4(1)'],
        ['party_member', 'SDCL 12-5-4(2)'],
      ],
      [['party_member', 'SDCL 12-6-3.2']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture, for the one listed party.
    expect(parties).toEqual(
      COUNTIES.map(([geoid, county]) => [
        `party:SD:${geoid}:republican`,
        `${county} Republican Party`,
      ]),
    );
    for (const [geoid, county] of COUNTIES) {
      const key = `party:SD:${geoid}:republican`;
      const offices = officesOf(run, key).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
      ]);
      // The committee seats: one committeeman and one committeewoman (12-5-13); the delegates: an
      // entry with no count, whose number is the party's, shown as one seat.
      expect(offices, key).toEqual([
        [
          `${county} Republican Party Delegate to the State Convention`,
          'party-precinct-committee',
          1,
          null,
          'primary_ballot',
          `county_approx:${key}`,
        ],
        [
          `${county} Republican Party Precinct Committeeman and Committeewoman`,
          'party-precinct-committee',
          2,
          2,
          'primary_ballot',
          `county_approx:${key}`,
        ],
      ]);
      // The party block's placeholder entry (the delegates, whose number is the party's) keeps its
      // flag; the committee seats' office is an ordinary one.
      expect(officesOf(run, key).map((o) => o.placeholder)).toEqual([true, false]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:SD:46099:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only.
    const partyKeys = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => r.template_key);
    expect([...new Set(partyKeys)].sort()).toEqual([COMMITTEE_KEY, DELEGATE_KEY]);
  });

  it('the seats are elected at each primary in the window', () => {
    // Window 2025-10-30 to 2029-12-03: the primaries of 2 June 2026 and 6 June 2028 (12-2-1).
    for (const [geoid] of COUNTIES) {
      for (const office of officesOf(run, `party:SD:${geoid}:republican`)) {
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        ).toEqual([
          ['2026-06-02', 'primary', 'republican'],
          ['2028-06-06', 'primary', 'republican'],
        ]);
      }
    }
  });

  it('each seat files with the county auditor by its own deadline', () => {
    const view = (title: string) => {
      const office = officesOf(run, 'party:SD:46103:republican').find((o) => o.title === title);
      return electionsOf(run, office?.slug ?? '').map((e) =>
        tracksOf(run, e.source_key).map((t) => [
          t.track,
          t.petition_opens,
          t.closes_on,
          t.closes_time,
          t.where_to_file,
        ]),
      );
    };
    // 12-5-4: the statement by the last Tuesday in March (31 March 2026, 28 March 2028), with no
    // opening day or hour.
    expect(
      view('Pennington County Republican Party Precinct Committeeman and Committeewoman'),
    ).toEqual([
      [['party_primary', null, '2026-03-31', null, 'the county auditor']],
      [['party_primary', null, '2028-03-28', null, 'the county auditor']],
    ]);
    // 12-6-4: the petition from 1 January to five p.m. on the last Tuesday of March before
    // SL 2026, ch 35 (31 March 2026), and on the third Tuesday of March after it (21 March 2028).
    expect(view('Pennington County Republican Party Delegate to the State Convention')).toEqual([
      [['party_primary', '2026-01-01', '2026-03-31', '17:00', 'the county auditor']],
      [['party_primary', '2028-01-01', '2028-03-21', '17:00', 'the county auditor']],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/sd, expanded with the state's
// module over the family's saved Minnehaha and Pennington counties. Chapters 12-5 and 12-6 fix no day
// on which a precinct committee member's or a delegate's term begins (12-5-13 states only the length);
// the qualifications they state are 12-5-4's and 12-6-3.2's. The harness grounds nothing, so every
// template quote reaches an office as low (PIPE-templates step 5).
describe('South Dakota statute pass, party', () => {
  const STATEMENT = 'https://sdlegislature.gov/api/Statutes/12-5-4.html';
  const PARTY_REGISTRATION = 'https://sdlegislature.gov/api/Statutes/12-6-3.2.html';
  const RESIDENT = {
    kind: 'residency',
    value: 'resident of the precinct',
    quote: 'Is a resident of the precinct',
    source_url: STATEMENT,
    confidence: 'low',
  };
  const MEMBER = {
    kind: 'party_member',
    value: 'registered as a member of the party named in the statement of candidacy',
    quote: 'Is registered as a member of the political party named in the statement',
    source_url: STATEMENT,
    confidence: 'low',
  };
  const AFFILIATED = {
    kind: 'party_member',
    value: 'a registered voter affiliated with the party',
    quote:
      'No person may sign a declaration of candidacy or be nominated as a political candidate for a party unless that person is a registered voter with that party affiliation.',
    source_url: PARTY_REGISTRATION,
    confidence: 'low',
  };
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'sd') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: sdRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** An office's eligibility rows that cite chapters 12-5 and 12-6 of the election code. */
  function partyChapterRows(slug: string, key: string) {
    const office = officesOf(merged, key).find((o) => o.slug === slug);
    return (office?.eligibility ?? []).filter((row) =>
      /^https:\/\/sdlegislature\.gov\/api\/Statutes\/12-[56]-[\d.]+\.html$/.test(
        row.source_url ?? '',
      ),
    );
  }

  it('party offices carry their statute fields', () => {
    // The merged folder holds the fragment's block unchanged.
    expect(asWritten(mergedCommittee)).toEqual(asWritten(committee));
    // O-D: no term start on either entry; the committee seats keep 12-5-13's two years.
    const normalised = merged.template.template.party_committee;
    expect(
      normalised.offices.map((o) => [o.key, o.term_start, o.term_years?.value ?? null]),
    ).toEqual([
      [COMMITTEE_KEY, null, 2],
      [DELEGATE_KEY, null, null],
    ]);
    expect(
      normalised.offices.map((o) => [o.key, o.eligibility.map((e) => [e.kind, e.citation])]),
    ).toEqual([
      [
        COMMITTEE_KEY,
        [
          ['residency', 'SDCL 12-5-4(1)'],
          ['party_member', 'SDCL 12-5-4(2)'],
        ],
      ],
      [DELEGATE_KEY, [['party_member', 'SDCL 12-6-3.2']]],
    ]);
    let seen = 0;
    for (const [geoid, county] of COUNTIES) {
      const key = `party:SD:${geoid}:republican`;
      for (const office of officesOf(merged, key)) {
        const committeeSeat =
          office.title === `${county} Republican Party Precinct Committeeman and Committeewoman`;
        expect(partyChapterRows(office.slug, key), office.title).toEqual(
          committeeSeat ? [RESIDENT, MEMBER] : [AFFILIATED],
        );
        expect(office.office_type_id, office.title).toBe('party-precinct-committee');
        expect(office.term_years, office.title).toBe(committeeSeat ? 2 : null);
        seen += 1;
      }
    }
    expect(seen).toBe(4);
  });
});
