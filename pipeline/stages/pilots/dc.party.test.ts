// The District of Columbia's party family (D-950, D-951) checked as its own fragment, before the
// state's folder has state.yaml: the fragment checked alone, merged and validated with the family's
// rules part, and expanded over the District's saved TIGER county (11001), which has no county
// government in the listing (08 PIPE-expand step 6). Every expected value is written by hand from
// data/templates/dc/party.yaml, the part and the published calendars its fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcRules } from '@citizenrun/rules/states/dc';
import { dcPartyPart } from '@citizenrun/rules/states/dc/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'party.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'dc', 'party');
const DEMOCRATIC = 'party:DC:11001:democratic';
const REPUBLICAN = 'party:DC:11001:republican';
const PARTY_KEYS = ['democratic-committee-member', 'republican-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature
 * and the federal block), which the part does not export: a stand-in part gives them no contest and
 * no track, so the merged fragment validates and expands with the family's part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [...legislature, federal.us_house, federal.us_senate];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      dcPartyPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      dcPartyPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'DC',
    holidays: (year) => ({ state: 'DC', year, holidays: [] }),
    parts: [dcPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'dc-party-'));
  const templatePath = join(scratch, 'dc.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

function entry(key: string): OfficeEntry {
  return only(fragment.template.party_committee.offices.filter((office) => office.key === key));
}

describe('District of Columbia party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'DC' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the part (validator rules 1 to 10).
    const validated = validateTemplateText(fragment.text, {
      state: 'DC',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the part's, and each of the part's ids is named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['democratic-committee-member', 'dc_party_democratic_committee', 'dc_party_primary'],
      ['republican-committee-member', 'dc_party_republican_committee', 'dc_party_primary'],
    ]);
    for (const id of [...dcPartyPart.schedules, ...dcPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it("each party's committee is chosen on its primary ballot at the party's request", () => {
    const committee = fragment.template.party_committee;
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('D.C. Code § 1-1001.10(a)(1)');
    expect(committee.unit).toBe('ward');
    expect(committee.seats_rule.citation).toBe('D.C. Code § 1-1001.08(l)(1)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    // Each party's plan sets its seats for each election: the entries count none (5.6 rule 2) and
    // each is narrowed to its own party's jurisdictions, which elect in different years.
    expect(entry('democratic-committee-member').applies_to?.name_pattern).toBe(
      '^.* Democratic Party$',
    );
    expect(entry('republican-committee-member').applies_to?.name_pattern).toBe(
      '^.* Republican Party$',
    );
    for (const key of PARTY_KEYS) {
      const office = entry(key);
      expect(office.placeholder).toBe(true);
      expect([
        office.seats.arrangement,
        office.seats.count,
        office.seats.district_count,
        office.seats.label_pattern,
        office.body_size,
        office.stagger,
        office.term_years,
      ]).toEqual(['at_large', null, null, null, null, [], null]);
      expect(office.office_type).toBe('party-committee');
      expect(office.partisan?.value).toBe(true);
    }
  });

  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per party of the block on the District's one TIGER county, named
    // after the county as stage 1 writes it, although the listing holds no county government.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      [DEMOCRATIC, 'District of Columbia Democratic Party'],
      [REPUBLICAN, 'District of Columbia Republican Party'],
    ]);
    // Each entry is narrowed to its own party's jurisdiction, so each gets exactly one office of
    // one seat (an entry with no count, PIPE-expand step 6), with no term (no section sets it).
    for (const [key, name] of parties) {
      expect(
        officesOf(run, key ?? '').map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
        ]),
        key,
      ).toEqual([
        [
          `${name ?? ''} Committee Member`,
          'party-committee',
          1,
          null,
          'primary_ballot',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const partyRefs = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyRefs.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
    for (const office of run.expand.offices.filter((o) =>
      o.jurisdiction_key.startsWith('party:'),
    )) {
      expect([
        office.pay_annual_cents,
        office.filing_fee_cents,
        office.where_to_file,
        office.signatures_required,
      ]).toEqual([null, null, null, null]);
    }
  });

  it('both committees are elected at the June 16, 2026 primary', () => {
    // The 3rd Tuesday of June 2026 (§ 1-1001.10(a)(3)(A)); both parties' 2026 plans ask for the
    // election. The window from 15 January 2026 holds no 2028 request yet.
    for (const [key, party] of [
      [DEMOCRATIC, 'democratic'],
      [REPUBLICAN, 'republican'],
    ] as const) {
      const [office] = officesOf(run, key);
      expect(
        electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
        key,
      ).toEqual([['2026-06-16', 'primary', party]]);
    }
  });

  it('a committee candidate files a nominating petition with the Board by 5:00 p.m. on 18 March 2026', () => {
    // The 2026 primary calendar: petitions from Friday 23 January; first filing day Saturday
    // 21 February moved to Monday 23 February; last day Wednesday 18 March, 5:00 p.m. No fee and no
    // signature count (the lesser-of rule has no shape here).
    const [office] = officesOf(run, DEMOCRATIC);
    const [election] = electionsOf(run, office?.slug ?? '');
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.signatures,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'party_primary',
        '2026-01-23',
        '2026-02-23',
        '2026-03-18',
        '17:00',
        null,
        null,
        'the District of Columbia Board of Elections',
      ],
    ]);
  });
});

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'dc');
const CODE_1001_08 = 'https://code.dccouncil.gov/us/dc/council/code/sections/1-1001.08';
const DEMOCRATIC_PLAN =
  'https://dcboe.org/getmedia/9facfe16-4846-4842-bb82-d68ab2a8a76b/DEM-2026-PARTY-PLAN_WEBSITE-VERSION.pdf';
const REPUBLICAN_PLAN =
  'https://dcboe.org/getmedia/6b2fde21-0d9a-4039-b281-3bfe0d93fce6/REP-2026-PARTY-PLAN_WEBSITE-VERSION.pdf';
const DEMOCRATIC_PLAN_CITATION =
  'D.C. Code § 1-1001.08(l)(1); DC Democratic 2026 Party Plan for Committee Offices';
const REPUBLICAN_PLAN_CITATION =
  'D.C. Code § 1-1001.08(l)(1); DC Republican 2026 Party Plan for Committee Offices';
const REGISTERED_VOTER = [
  'registered_voter',
  'a qualified elector registered in the District',
  CODE_1001_08,
  'D.C. Code § 1-1001.08(a)(1)',
] as const;

/** The Code's residency qualification the statute pass adds to both entries (D-942). */
const CODE_RESIDENCY = [
  'residency',
  'a bona fide resident of the District continuously since the start of the 90 days ending on the election date',
  CODE_1001_08,
  'D.C. Code § 1-1001.08(b)(1)(A)',
] as const;

/** Each entry's eligibility after the pass, by hand from the fragment: kind, value, page, citation. */
const PASS_ROWS = {
  'democratic-committee-member': [
    REGISTERED_VOTER,
    [
      'party_member',
      'registered as a Democrat in the District; a ward candidate registered in that ward',
      DEMOCRATIC_PLAN,
      DEMOCRATIC_PLAN_CITATION,
    ],
    CODE_RESIDENCY,
  ],
  'republican-committee-member': [
    REGISTERED_VOTER,
    ['party_member', 'a registered Republican', REPUBLICAN_PLAN, REPUBLICAN_PLAN_CITATION],
    [
      'residency',
      'a ward chairperson resides in the ward, continuously since filing petitions',
      REPUBLICAN_PLAN,
      REPUBLICAN_PLAN_CITATION,
    ],
    CODE_RESIDENCY,
  ],
};

/** The expansion's order of eligibility kinds (B-offices); entry order holds within a kind. */
const KIND_ORDER = ['min_age', 'residency', 'registered_voter', 'party_member', 'other'];

describe('District of Columbia statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved unit, the District's one TIGER county.
  let mergedText: string;
  let mergedOffices: readonly OfficeEntry[];
  let merged: PilotRun;

  beforeAll(async () => {
    mergedText = await readTemplateFile(TEMPLATE);
    mergedOffices = (parseYaml(mergedText, 'dc') as { party_committee: { offices: OfficeEntry[] } })
      .party_committee.offices;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: dcRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', async () => {
    // The merged template holds the fragment's committee unchanged.
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'dc/party') as {
      party_committee: unknown;
    };
    expect(parseYaml(mergedText, 'dc')).toMatchObject({ party_committee: own.party_committee });
    // Each entry: the wave's rows, then § 1-1001.08(b)(1)(A)'s residency, quoted from the Code.
    expect(
      Object.fromEntries(
        mergedOffices.map((o) => [
          o.key,
          o.eligibility.map((e) => [e.kind, e.value, e.source_url, e.citation]),
        ]),
      ),
    ).toEqual(PASS_ROWS);
    // O-D: no section read states when a committee member's term begins (party rules set the term).
    expect(
      merged.template.template.party_committee.offices.map((o) => [o.key, o.term_start]),
    ).toEqual([
      ['democratic-committee-member', null],
      ['republican-committee-member', null],
    ]);
    // Each party office of the saved county carries its entry's rows in the expansion's kind order,
    // with the fragment's quotes and pages; the harness grounds nothing, so each is low.
    for (const [key, entryKey] of [
      [DEMOCRATIC, 'democratic-committee-member'],
      [REPUBLICAN, 'republican-committee-member'],
    ] as const) {
      const source = only(mergedOffices.filter((o) => o.key === entryKey));
      const expected = source.eligibility
        .map((e, index) => ({ e, index, rank: KIND_ORDER.indexOf(e.kind) }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map(({ e }) => ({
          kind: e.kind,
          value: e.value,
          quote: e.quote,
          source_url: e.source_url,
          confidence: 'low',
        }));
      const office = only(officesOf(merged, key));
      expect(office.office_type_id).toBe('party-committee');
      expect(office.eligibility, key).toEqual(expected);
      expect(
        office.eligibility?.filter((e) => e.source_url === CODE_1001_08).map((e) => e.kind),
        key,
      ).toEqual(['residency', 'registered_voter']);
    }
  });
});
