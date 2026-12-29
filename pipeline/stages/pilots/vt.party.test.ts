// Vermont's party family (the town and county committees) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/vt/party.yaml, 17 V.S.A. §§ 2304, 2305, 2308 and 2317 and the family's rules part,
// over the captured tiger:county districts of Chittenden County (50007) and Essex County (50009).
// The statute pass block reads the merged folder with the registered module.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtRules } from '@citizenrun/rules/states/vt';
import {
  VT_PARTY_NO_FILING,
  VT_PARTY_NO_PUBLIC_ELECTION,
  vtPartyPart,
} from '@citizenrun/rules/states/vt/party';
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

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'vt');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'party');
const CHAPTER_45 = 'https://legislature.vermont.gov/statutes/fullchapter/17/045';

/** The three major parties the Secretary of State's parties page lists, in the fragment's order. */
const PARTIES = [
  ['democratic', 'Democratic'],
  ['progressive', 'Progressive'],
  ['republican', 'Republican'],
] as const;
/** Chittenden County and Essex County, the two counties of the saved capture. */
const COUNTIES = [
  ['50007', 'Chittenden County'],
  ['50009', 'Essex County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Vermont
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
  const own = (id: string) => id.startsWith('vt_party_');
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
    state: 'VT',
    holidays: (year) => ({ state: 'VT', year, holidays: federalHolidays(year) }),
    parts: [vtPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'vt-party-'));
  const templatePath = join(scratch, 'vt.yaml');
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

describe('Vermont party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'VT' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'VT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...vtPartyPart.schedules, ...vtPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('vt_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // § 2304(a)(1): the town caucus elects the town committee, of the size the caucus deems
    // necessary, for two years; the schema has no town unit, so `district` stands for it.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('17 V.S.A. § 2304(a)(1)');
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('17 V.S.A. § 2304(a)(1)');
    expect(committee.seats_rule.quote).toContain(
      'consisting of such number of voters of the town as the caucus deems necessary',
    );
    expect(committee.term_years?.value).toBe(2);
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(committee.offices.map((o) => [o.key, o.office_type, o.placeholder])).toEqual([
      ['town-committee-member', 'party-precinct-committee', true],
      ['county-committee-member', 'party-committee', true],
    ]);
    expect(committee.offices.map((o) => [o.term_years?.value, o.term_years?.citation])).toEqual([
      [2, '17 V.S.A. § 2304(a)(1)'],
      [2, '17 V.S.A. § 2308(c)'],
    ]);
    for (const entry of committee.offices) {
      expect(entry.seats.count).toBeNull();
      expect(entry.term_start).toBeNull();
      expect(entry.schedule).toBe(VT_PARTY_NO_PUBLIC_ELECTION);
      expect(entry.track_set).toBe(VT_PARTY_NO_FILING);
      expect(entry.partisan?.value).toBe(true);
      for (const row of entry.eligibility) {
        expect(row.source_url).toBe(CHAPTER_45);
      }
    }
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', '17 V.S.A. § 2305(b)'],
      ['other', '17 V.S.A. § 2317'],
    ]);
    expect(committee.offices[1]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', '17 V.S.A. § 2308(b)'],
      ['other', '17 V.S.A. § 2305(a)(2)'],
      ['other', '17 V.S.A. § 2317'],
      // Added by the statute pass (D-942): a member of the county committee is a voter of the county.
      ['registered_voter', '17 V.S.A. § 2309(b)(2)'],
    ]);
    // Vermont's open primary: the code states no party-membership rule for either seat.
    for (const entry of committee.offices) {
      expect(entry.eligibility.map((e) => e.kind)).not.toContain('party_member');
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // The output is in key order: one jurisdiction per county of the capture and party.
    const expected = COUNTIES.flatMap(([geoid, county]) =>
      PARTIES.map(([key, label]) => [`party:VT:${geoid}:${key}`, `${county} ${label} Party`]),
    ).sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
    expect(parties).toEqual(expected);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
          o.placeholder,
        ])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      // A town and a county committee office per county party, each one seat and flagged as a
      // placeholder: the sizes are the caucus's and the State committee's (§§ 2304(a)(1),
      // 2308(a)), so no count is written; both terms two years.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} County Committee Member`,
          'party-committee',
          1,
          2,
          'party_meeting',
          `county_approx:${key ?? ''}`,
          true,
        ],
        [
          `${name ?? ''} Town Committee Member`,
          'party-precinct-committee',
          1,
          2,
          'caucus',
          `county_approx:${key ?? ''}`,
          true,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:VT:50007:progressive',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    expect(district?.jurisdiction_key).toBe('party:VT:50007:progressive');
  });

  it('party committees per county and party', () => {
    // The brief's case: one party jurisdiction per party in each county, each office carrying
    // `party_selection` cited, and no election because the selection is not `primary_ballot`.
    for (const [geoid] of COUNTIES) {
      for (const [key] of PARTIES) {
        const offices = officesOf(run, `party:VT:${geoid}:${key}`);
        expect(offices).toHaveLength(2);
        for (const office of offices) {
          // The caucus elects the town committee, whose first meeting elects the county's members.
          const town = office.office_type_id === 'party-precinct-committee';
          expect(office.party_selection).toBe(town ? 'caucus' : 'party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            town ? '17 V.S.A. § 2304(a)(1)' : '17 V.S.A. § 2305(a)(2)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('Vermont statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Chittenden and Essex Counties. Every expected value is written
  // by hand from 17 V.S.A. §§ 2302, 2304, 2305, 2308, 2309 and 2317 on the General Assembly's site.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  const TOWN_ELECTION =
    'At the time and place set for the town caucus, the voters of the party residing in the town shall meet in caucus and proceed to elect a town committee, consisting of such number of voters of the town as the caucus deems necessary, to serve during the following two years or until their successors are elected or appointed.';
  const TOWN_VOTERS =
    'All officers and other members of the town committee and all delegates to the county committee shall be voters of the town.';
  const ONE_PARTY =
    'A voter shall not vote in a town, county, or State caucus of more than one party in the same 12-month period, nor shall any voter simultaneously hold membership on the committees of more than one political party.';
  const DELEGATE_VOTERS =
    'Delegates to the county committee shall be voters of the town, but need not be members of the town committee.';
  const FIRST_MEETING =
    'At this meeting, members of the town committee shall elect committee officers and delegates to the county committee.';
  const COUNTY_VOTERS =
    'All officers and other members of the county committee and all delegates to the State committee shall be voters of the county.';

  /** Each entry's rows in the fragment's order: [kind, value, source_url, quote]. */
  const ROWS = {
    'town-committee-member': [
      ['registered_voter', 'a voter of the town', CHAPTER_45, TOWN_VOTERS],
      [
        'other',
        "not a member of another political party's committee at the same time",
        CHAPTER_45,
        ONE_PARTY,
      ],
    ],
    'county-committee-member': [
      [
        'registered_voter',
        'a voter of the town that elects the delegate; need not be a member of the town committee',
        CHAPTER_45,
        DELEGATE_VOTERS,
      ],
      [
        'other',
        'elected by the town committee at its first meeting, held immediately after the town caucus',
        CHAPTER_45,
        FIRST_MEETING,
      ],
      [
        'other',
        "not a member of another political party's committee at the same time",
        CHAPTER_45,
        ONE_PARTY,
      ],
      ['registered_voter', 'a voter of the county', CHAPTER_45, COUNTY_VOTERS],
    ],
  } as const;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'VT',
      officeTypeIds,
      powerIds,
      rules: vtRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: vtRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    expect(merged.party_committee.selection.quote).toBe(TOWN_ELECTION);
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([
      'town-committee-member',
      'county-committee-member',
    ]);

    // Written explicitly on both entries: chapter 45 fixes no day a term begins. The town committee
    // serves from a caucus on a day the State chair sets within September 10 to 30 of odd years
    // (§§ 2302(a), 2304(a)(1)); the delegates from their election at the town committee's first
    // meeting right after it (§§ 2305(a), 2308(c)).
    for (const [index, written] of committee.offices.entries()) {
      expect('term_start' in written, written.key).toBe(true);
      expect(written.term_start, written.key).toBeNull();
      expect(merged.party_committee.offices[index]?.term_start, written.key).toBeNull();
      expect(
        mergedRun.template.template.party_committee.offices[index]?.term_start,
        written.key,
      ).toBeNull();
      expect(merged.party_committee.offices[index]?.term_years?.value, written.key).toBe(2);
    }

    // The code's qualifications, as the fragment writes them; chapter 45 states no incompatible
    // office, so no job restriction.
    for (const entry of merged.party_committee.offices) {
      const rows = ROWS[entry.key as keyof typeof ROWS];
      expect(
        entry.eligibility.map((e) => [e.kind, e.value, e.source_url, e.quote]),
        entry.key,
      ).toEqual(rows);
      expect(entry.job_restrictions, entry.key).toEqual([]);
    }

    // The state writes no common row, so a saved county's party offices carry exactly the entry's
    // rows, ordered by kind with the entry's order kept within a kind (PIPE-expand step 2: the
    // registered-voter rows before the others); the harness grounds nothing, so every row is low.
    // No office has an election.
    expect(merged.eligibility_common).toEqual([]);
    const byKind = (kind: string) => (kind === 'registered_voter' ? 0 : 1);
    const expected = (key: keyof typeof ROWS) =>
      [...ROWS[key]]
        .sort((a, b) => byKind(a[0]) - byKind(b[0]))
        .map(([kind, value, sourceUrl, quote]) => ({
          kind,
          value,
          quote,
          source_url: sourceUrl,
          confidence: 'low',
        }));
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const jurisdiction = `party:VT:${geoid}:${party}`;
        const offices = [...officesOf(mergedRun, jurisdiction)].sort((a, b) =>
          a.office_type_id.localeCompare(b.office_type_id),
        );
        expect(
          offices.map((o) => [o.title, o.office_type_id, o.term_years, o.party_selection]),
          jurisdiction,
        ).toEqual([
          [
            `${county} ${label} Party County Committee Member`,
            'party-committee',
            2,
            'party_meeting',
          ],
          [
            `${county} ${label} Party Town Committee Member`,
            'party-precinct-committee',
            2,
            'caucus',
          ],
        ]);
        const [countyMember, townMember] = offices;
        expect(countyMember?.eligibility, jurisdiction).toEqual(
          expected('county-committee-member'),
        );
        expect(townMember?.eligibility, jurisdiction).toEqual(expected('town-committee-member'));
        for (const office of offices) {
          expect(electionsOf(mergedRun, office.slug), jurisdiction).toEqual([]);
        }
      }
    }
  });
});
