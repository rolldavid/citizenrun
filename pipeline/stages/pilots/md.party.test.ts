// Maryland's party family (each principal party's county central committee) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/md/party.yaml, Election Law §§ 4-202, 4-203, 5-302, 5-303, 5-401 and 8-201,
// the State Board of Elections' 2026 calendar, and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import { mdPartyPart } from '@citizenrun/rules/states/md/party';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'md', 'party');

/**
 * Carroll County, a county with a county government, and Baltimore City, a TIGER county with none
 * (its stage 1 county district belongs to the state), in key order.
 */
const COUNTIES = [
  ['24013', 'Carroll County'],
  ['24510', 'Baltimore city'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const CARROLL_KEY = 'carroll-republican-central-committee';
const MEMBER_KEY = 'county-central-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Maryland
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
  const own = (id: string) => id.startsWith('md_party_');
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
    state: 'MD',
    holidays: (year) => ({ state: 'MD', year, holidays: federalHolidays(year) }),
    parts: [mdPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'md-party-'));
  const templatePath = join(scratch, 'md.yaml');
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

describe('Maryland party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MD' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MD',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...mdPartyPart.schedules, ...mdPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('md_party_')).toBe(true);
    }
  });

  it('central committees follow the Election Law Article', () => {
    // § 4-202(a): elected at a primary, the number of members the party's constitution's except
    // where § 4-203 fixes it; § 4-203(e): Carroll County's Republican committee, nine at large.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('Md. Code, Election Law § 4-202(a)(1)');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('Md. Code, Election Law § 4-202(a)(2)');
    expect(committee.term_years?.value).toBe(4);
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern ?? null,
        o.seats.arrangement,
        o.seats.count?.value ?? null,
        o.seats.count?.citation ?? null,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        CARROLL_KEY,
        'party-committee',
        '^Carroll County Republican Party$',
        'at_large',
        9,
        'Md. Code, Election Law § 4-203(e)',
        4,
        'md_party_central_committee',
        'md_party_central_committee',
        false,
      ],
      [
        MEMBER_KEY,
        'party-committee',
        '^(?!Carroll County Republican Party$).*$',
        'at_large',
        null,
        null,
        4,
        'md_party_central_committee',
        'md_party_central_committee',
        true,
      ],
    ]);
    // The wave's two leading rows; the statute pass appends its own (below).
    expect(
      committee.offices.map((o) => o.eligibility.slice(0, 2).map((e) => [e.kind, e.citation])),
    ).toEqual([
      [
        ['party_member', 'Md. Code, Election Law § 5-203(a)(2)'],
        ['residency', 'Md. Code, Election Law § 4-202(c)(1)'],
      ],
      [
        ['party_member', 'Md. Code, Election Law § 5-203(a)(2)'],
        ['residency', 'Md. Code, Election Law § 4-202(c)(1)'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Central committees per county and party: one party jurisdiction per TIGER county and party,
    // Baltimore City (no county government) included, each with exactly one office.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:MD:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    const view = (jurisdiction: string) =>
      officesOf(run, jurisdiction).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
        o.placeholder,
      ]);
    const row = (name: string, jurisdiction: string, seats: number, placeholder: boolean) => [
      `${name} Central Committee Member`,
      'party-committee',
      seats,
      4,
      'primary_ballot',
      `county_approx:${jurisdiction}`,
      placeholder,
    ];
    // Carroll County's Republicans: the nine members of § 4-203(e). Every other committee: the
    // placeholder entry's one office, its count not known yet.
    expect(view('party:MD:24013:republican')).toEqual([
      row('Carroll County Republican Party', 'party:MD:24013:republican', 9, false),
    ]);
    expect(view('party:MD:24013:democratic')).toEqual([
      row('Carroll County Democratic Party', 'party:MD:24013:democratic', 1, true),
    ]);
    expect(view('party:MD:24510:democratic')).toEqual([
      row('Baltimore city Democratic Party', 'party:MD:24510:democratic', 1, true),
    ]);
    expect(view('party:MD:24510:republican')).toEqual([
      row('Baltimore city Republican Party', 'party:MD:24510:republican', 1, true),
    ]);
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:MD:24510:democratic',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only, each entry on its own party jurisdictions (sorted by jurisdiction).
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => [r.jurisdiction_key, r.template_key])
      .sort(([a], [b]) => ((a ?? '') < (b ?? '') ? -1 : 1));
    expect(refs).toEqual([
      ['party:MD:24013:democratic', MEMBER_KEY],
      ['party:MD:24013:republican', CARROLL_KEY],
      ['party:MD:24510:democratic', MEMBER_KEY],
      ['party:MD:24510:republican', MEMBER_KEY],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-07 holds the gubernatorial primary of 23 June 2026, the fourth Tuesday
    // in June (§ 8-201(a)(2)(i)); the next, 25 June 2030, is outside it. Each party's committee is
    // elected at its own party's primary.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const jurisdiction = `party:MD:${geoid}:${party}`;
        expect(
          officesOf(run, jurisdiction).map((o) =>
            electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party]),
          ),
          jurisdiction,
        ).toEqual([
          [
            ['2026-06-23', 'primary', party],
            ['2030-06-25', 'primary', party],
          ],
        ]);
      }
    }
  });

  it('each member files a certificate with the local board by 9 p.m.', () => {
    // 2026: by 9 p.m. on 24 February, the last Tuesday in February (§ 5-303(a)(1)), with the
    // county's local board (§ 5-302(c)(1)); the dates and the hour are local.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const [office] = officesOf(run, `party:MD:${geoid}:${party}`);
        const tracks = electionsOf(run, office?.slug ?? '').flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            t.track,
            t.opens_on,
            t.closes_on,
            t.closes_time,
            t.where_to_file,
          ]),
        );
        expect(tracks, `${geoid} ${party}`).toEqual([
          [
            'party_primary',
            null,
            '2026-02-24',
            '21:00',
            'The local board of elections of the county',
          ],
          [
            'party_primary',
            null,
            '2030-02-26',
            '21:00',
            'The local board of elections of the county',
          ],
        ]);
      }
    }
  });
});

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'md');
const ELECTION_LAW = (section: string) =>
  `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gel&section=${section}&enactments=false`;

/**
 * Each entry's eligibility after the pass, written by hand from the fragment: kind, value, citation
 * and page. The wave's two rows, then the candidate qualifications of §§ 5-202 and 5-201.
 */
const PASS_ROWS = [
  [
    'party_member',
    'a registered voter affiliated with the party',
    'Md. Code, Election Law § 5-203(a)(2)',
    ELECTION_LAW('5-203'),
  ],
  [
    'residency',
    'a resident of the county',
    'Md. Code, Election Law § 4-202(c)(1)',
    ELECTION_LAW('4-202'),
  ],
  [
    'registered_voter',
    'a registered voter at an address that meets any residence requirement for the office',
    'Md. Code, Election Law § 5-202',
    ELECTION_LAW('5-202'),
  ],
  [
    'other',
    "meets the qualifications the party's constitution or bylaws establish for the office",
    'Md. Code, Election Law § 5-201',
    ELECTION_LAW('5-201'),
  ],
] as const;

describe('Maryland statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Carroll County and Baltimore City.
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'md') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: mdRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(committee);
    for (const office of mergedCommittee.offices) {
      expect(
        office.eligibility.map((e) => [e.kind, e.value, e.citation, e.source_url]),
        office.key,
      ).toEqual(PASS_ROWS);
    }
    // O-D: tenure begins at the certification of the results, or for a Republican member on the
    // 14th day after the gubernatorial general election (§ 4-202(f)): no fixed day, no term start.
    expect(
      merged.template.template.party_committee.offices.map((o) => [o.key, o.term_start]),
    ).toEqual([
      [CARROLL_KEY, null],
      [MEMBER_KEY, null],
    ]);
    // Every party office of the saved counties carries the four rows in the expansion's kind order
    // (residency, registered_voter, party_member, other), each with the fragment's quote and page.
    // The entry's § 5-202 row takes the place of the state's common registered-voter row (Md. Const.
    // art. I, § 12), so no office carries the constitution's row. The harness grounds nothing, so
    // each row is low.
    const source = mergedCommittee.offices[1]?.eligibility ?? [];
    expect(source).toHaveLength(4);
    const rows = [1, 2, 0, 3].map((i) => ({
      kind: source[i]?.kind,
      value: source[i]?.value,
      quote: source[i]?.quote,
      source_url: source[i]?.source_url,
      confidence: 'low',
    }));
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const jurisdiction = `party:MD:${geoid}:${party}`;
        const offices = officesOf(merged, jurisdiction);
        expect(
          offices.map((o) => o.office_type_id),
          jurisdiction,
        ).toEqual(['party-committee']);
        for (const office of offices) {
          expect(office.eligibility, jurisdiction).toEqual(rows);
        }
      }
    }
  });
});
