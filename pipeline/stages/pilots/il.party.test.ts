// Illinois's party family (D-950, D-951): its fragment checked alone, the entries it took from the
// single file, and its party committees expanded over the captured county rows of Cook (17031) and
// DeKalb (17037) with the state's module composed with the family's part. Every expected value is
// written by hand from data/templates/il/party.yaml, 10 ILCS 5/7-8(b) and the rules modules.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ilRules } from '@citizenrun/rules/states/il';
import { ilBaseRules } from '@citizenrun/rules/states/il/base';
import { ilPartyPart } from '@citizenrun/rules/states/il/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'il', 'party.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'il',
  'single-file',
  'zz-il.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il', 'party');
const PARTY_KEYS = ['precinct-committeeperson', 'ward-or-township-committeeperson'];

const MODULE: StateRules = composeStateRules({
  state: 'IL',
  holidays: (year) => ilRules.holidays(year),
  base: ilBaseRules,
  parts: [ilPartyPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature
 * and the federal block), which no Illinois module exports: a stand-in part gives them no contest
 * and no track, so the merged fragment validates and expands with the real module.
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
      MODULE.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      MODULE.trackSets,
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
    state: 'IL',
    holidays: (year) => ilRules.holidays(year),
    base: ilBaseRules,
    parts: [ilPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'il-party-'));
  const templatePath = join(scratch, 'il.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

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

function entry(committee: PartyCommittee, key: string): OfficeEntry {
  return only(committee.offices.filter((office) => office.key === key));
}

describe('Illinois party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'IL' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the module and its part.
    const { powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(fragment.text, {
      state: 'IL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the base module's or the part's, and the part's are named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['precinct-committeeperson', 'il_general_primary', 'il_precinct_committee'],
      ['ward-or-township-committeeperson', 'il_party_ward_township', 'il_precinct_committee'],
      ['county-chair', 'il_party_county_chair', 'il_party_no_filing'],
    ]);
    for (const office of committee.offices) {
      expect(MODULE.schedules).toContain(office.schedule);
      expect(MODULE.trackSets).toContain(office.track_set);
    }
    for (const id of [...ilPartyPart.schedules, ...ilPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it('the precinct entry preserves its identity and adds a county convention vote', async () => {
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'il.yaml'),
    ).party_committee;
    const moved = fragment.template.party_committee;
    // The block's own fields.
    const { offices: singleOffices, ...singleBlock } = single;
    expect({ ...moved, offices: singleOffices }).toEqual({
      ...singleBlock,
      offices: singleOffices,
    });
    // The single file's office keeps its identity, with added duties under 7-8 and 7-9.
    expect(singleOffices.map((o) => o.key)).toEqual(['precinct-committeeperson']);
    const before = entry(single, 'precinct-committeeperson');
    const after = entry(moved, 'precinct-committeeperson');
    const { applies_to: beforeApplies, eligibility: beforeEligibility, ...beforeRest } = before;
    const {
      applies_to: afterApplies,
      eligibility: afterEligibility,
      per_precinct: afterPerPrecinct,
      ...afterRest
    } = after;
    expect(beforeRest.powers).toEqual([]);
    expect(beforeRest.pay).toBeNull();
    expect(afterRest.powers).toMatchObject([
      {
        power: 'party-nominations',
        source_url: 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-9.htm',
        quote: expect.stringContaining('electing from its own number a chair'),
      },
    ]);
    expect(afterRest.pay).toEqual({ local: true });
    expect({ ...afterRest, powers: [], pay: null }).toEqual(beforeRest);
    expect([beforeApplies, beforeEligibility, before.per_precinct]).toEqual([null, [], undefined]);
    // Elected precinct by precinct (D-318's precinct seats).
    expect(afterPerPrecinct).toBe(true);
    // 7-8(b): "except in counties having a population of 2,000,000 or over" (Cook alone).
    expect(afterApplies).toEqual({
      name_pattern: '^(?!Cook County ).*$',
      population_min: null,
      population_max: null,
    });
    // The family's two rows from 7-8 lead; the statute pass appends 7-10's after them (D-942).
    expect(afterEligibility.slice(0, 2).map((e) => [e.kind, e.value, e.citation])).toEqual([
      ['residency', 'bona fide resident of the precinct', '10 ILCS 5/7-8(b)'],
      ['other', 'not ineligible to vote because of a felony conviction', '10 ILCS 5/7-8'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      ['party:IL:17031:democratic', 'Cook County Democratic Party'],
      ['party:IL:17031:republican', 'Cook County Republican Party'],
      ['party:IL:17037:democratic', 'DeKalb County Democratic Party'],
      ['party:IL:17037:republican', 'DeKalb County Republican Party'],
      ['party:IL:state:democratic', 'Illinois Democratic Party'],
      ['party:IL:state:republican', 'Illinois Republican Party'],
    ]);
    const view = (key: string) =>
      officesOf(run, key).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
      ]);
    // Cook: no precinct committeeperson (7-8(b)); its ward and township committeepersons, whose
    // number no source states, as one seat each party.
    expect(view('party:IL:17031:democratic')).toEqual([
      [
        'Cook County Democratic Party County Chair',
        'party-committee',
        1,
        null,
        'party_meeting',
        'county_approx:party:IL:17031:democratic',
      ],
      [
        'Cook County Democratic Party Ward or Township Committeeperson',
        'party-committee',
        1,
        4,
        'primary_ballot',
        'county_approx:party:IL:17031:democratic',
      ],
    ]);
    expect(view('party:IL:17031:republican')).toEqual([
      [
        'Cook County Republican Party County Chair',
        'party-committee',
        1,
        null,
        'party_meeting',
        'county_approx:party:IL:17031:republican',
      ],
      [
        'Cook County Republican Party Ward or Township Committeeperson',
        'party-committee',
        1,
        4,
        'primary_ballot',
        'county_approx:party:IL:17031:republican',
      ],
    ]);
    // DeKalb: one county chair and one precinct committeeperson office per party.
    expect(view('party:IL:17037:democratic')).toEqual([
      [
        'DeKalb County Democratic Party County Chair',
        'party-committee',
        1,
        null,
        'party_meeting',
        'county_approx:party:IL:17037:democratic',
      ],
      [
        'DeKalb County Democratic Party Precinct Committeeperson',
        'party-precinct-committee',
        1,
        2,
        'primary_ballot',
        'county_approx:party:IL:17037:democratic',
      ],
    ]);
    expect(view('party:IL:17037:republican')).toEqual([
      [
        'DeKalb County Republican Party County Chair',
        'party-committee',
        1,
        null,
        'party_meeting',
        'county_approx:party:IL:17037:republican',
      ],
      [
        'DeKalb County Republican Party Precinct Committeeperson',
        'party-precinct-committee',
        1,
        2,
        'primary_ballot',
        'county_approx:party:IL:17037:republican',
      ],
    ]);
    // The family's county-party offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter(
      (r) => r.jurisdiction_kind === 'party' && !r.jurisdiction_key.includes(':state:'),
    );
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual([
      'county-chair',
      ...PARTY_KEYS,
    ]);
  });

  it("Cook County's committeepersons are elected at each general primary, in turn", () => {
    // Window 2025-10-12 to 2029-11-15. Townships in 2026 (1970 and every 4 years), wards in 2028
    // (1972 and every 4 years); the third Tuesday in March: 17 March 2026, 21 March 2028.
    for (const party of ['democratic', 'republican']) {
      const office = only(
        officesOf(run, `party:IL:17031:${party}`).filter((o) =>
          o.title.endsWith('Ward or Township Committeeperson'),
        ),
      );
      expect(electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
        ['2026-03-17', 'primary', party],
        ['2028-03-21', 'primary', party],
      ]);
      const precinct = only(
        officesOf(run, `party:IL:17037:${party}`).filter(
          (o) => o.office_type_id === 'party-precinct-committee',
        ),
      );
      expect(
        electionsOf(run, precinct.slug).map((e) => [e.election_date, e.kind, e.party]),
      ).toEqual([
        ['2026-03-17', 'primary', party],
        ['2028-03-21', 'primary', party],
      ]);
      const chair = only(
        officesOf(run, `party:IL:17037:${party}`).filter((o) => o.title.endsWith(' County Chair')),
      );
      expect(electionsOf(run, chair.slug)).toEqual([]);
    }
  });

  it('publishes the petition window and separate ten-signer proof only on the non-Cook precinct primary', () => {
    for (const county of ['17031', '17037']) {
      const office = only(
        officesOf(run, 'party:IL:' + county + ':democratic').filter(
          (o) => !o.title.endsWith(' County Chair'),
        ),
      );
      const election = only(
        electionsOf(run, office.slug).filter((e) => e.election_date === '2028-03-21'),
      );
      const tracks = tracksOf(run, election.source_key);
      expect(tracks.map((t) => t.track)).toEqual(['party_primary', 'write_in']);
      for (const t of tracks) {
        if (county === '17037' && t.track === 'party_primary') {
          expect(t).toMatchObject({
            opens_on: '2027-11-01',
            closes_on: '2027-11-08',
            petition_opens: '2027-08-10',
            petition_due: '2027-11-08',
            signatures: 10,
            fee_cents: 0,
            field_meta: {
              signatures: {
                rule_citation: '10 ILCS 5/7-10(i)',
                source_url:
                  'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-10.htm',
              },
              petition_opens: { rule_citation: '10 ILCS 5/7-10' },
            },
          });
        } else
          expect(t).toMatchObject({
            signatures: t.track === 'write_in' ? 0 : null,
            petition_opens: null,
            petition_due: null,
            fee_cents: 0,
          });
      }
    }
  });

  it('the Cook committeepersons file with the county clerk on the published 2026 dates', () => {
    const office = only(
      officesOf(run, 'party:IL:17031:democratic').filter((o) =>
        o.title.endsWith('Ward or Township Committeeperson'),
      ),
    );
    const election = only(
      electionsOf(run, office.slug).filter((e) => e.election_date === '2026-03-17'),
    );
    // 10 ILCS 5/7-12(5) and the 2026 State Board calendar: 27 October to 3 November 2025; the
    // write-in declaration 61 days before the primary, Thursday 15 January 2026 (7-59(b)).
    expect(
      tracksOf(run, election.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.where_to_file,
      ]),
    ).toEqual([
      ['party_primary', '2025-10-27', '2025-11-03', 'the county clerk'],
      ['write_in', null, '2026-01-15', 'the proper election authority or authorities'],
    ]);
    const intent = tracksOf(run, election.source_key).find((t) => t.track === 'write_in');
    expect(intent?.field_meta.where_to_file).toMatchObject({
      source_url: expect.stringContaining('K7-59.htm'),
      quote: 'with the proper election authority or authorities',
    });
  });

  it('a committeeperson must live where elected', () => {
    const cook = fragment.template.party_committee;
    const wardOrTownship = entry(cook, 'ward-or-township-committeeperson');
    expect(wardOrTownship.placeholder).toBe(true);
    expect(wardOrTownship.seats.count).toBeNull();
    // The family's three rows from 7-8 lead; the statute pass appends 7-10's after them (D-942).
    expect(wardOrTownship.eligibility.slice(0, 3).map((e) => [e.kind, e.value])).toEqual([
      ['residency', 'resident of the ward'],
      ['residency', 'resident of the township or part of a township outside Chicago'],
      ['other', 'not ineligible to vote because of a felony conviction'],
    ]);
    const office = only(
      officesOf(run, 'party:IL:17031:republican').filter((o) =>
        o.title.endsWith('Ward or Township Committeeperson'),
      ),
    );
    expect((office.eligibility ?? []).filter((e) => e.kind === 'residency')).toHaveLength(2);
  });
});

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'il');
const STATEMENT = 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-10.htm';
const SECTION_7_8 = 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-8.htm';

/** The pass's three 7-10 rows, written by hand from the fragment: kind, value, citation. */
const STATEMENT_ROWS = [
  ['party_member', 'qualified primary voter of the party', '10 ILCS 5/7-10'],
  ['registered_voter', 'qualified voter where the candidate resides', '10 ILCS 5/7-10'],
  ['other', 'not a candidate in the primary of more than one party', '10 ILCS 5/7-10'],
] as const;

describe('Illinois statute pass, party', () => {
  let merged: PilotRun;
  let committee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    committee = StateTemplateSchema.parse(parseYaml(text, 'il')).party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: ilRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The fragment: each committeeperson entry ends with the three rows of the statement of
    // candidacy every candidate swears (10 ILCS 5/7-10), each quoted from that section's page.
    for (const key of PARTY_KEYS) {
      const rows = entry(committee, key).eligibility;
      const added = rows.slice(-3);
      expect(added.map((e) => [e.kind, e.value, e.citation])).toEqual(STATEMENT_ROWS);
      for (const row of added) {
        expect(row.source_url).toBe(STATEMENT);
      }
      // 7-8 fixes when a committeeperson's term ends ("until the date of the primary"), not the day
      // it begins, so the pass writes no term start.
      expect(entry(committee, key).term_start).toBeNull();
    }

    // DeKalb (17037): the precinct committeeperson's rows, in the expansion's kind order, each with
    // the fragment's quote and page.
    const precinctRows = entry(committee, 'precinct-committeeperson').eligibility;
    for (const party of ['democratic', 'republican']) {
      const office = only(
        officesOf(merged, `party:IL:17037:${party}`).filter(
          (o) => o.office_type_id === 'party-precinct-committee',
        ),
      );
      expect(office.office_type_id).toBe('party-precinct-committee');
      const eligibility = office.eligibility ?? [];
      expect(eligibility.map((e) => [e.kind, e.value, e.source_url])).toEqual([
        ['residency', 'bona fide resident of the precinct', SECTION_7_8],
        ['registered_voter', 'qualified voter where the candidate resides', STATEMENT],
        ['party_member', 'qualified primary voter of the party', STATEMENT],
        ['other', 'not ineligible to vote because of a felony conviction', SECTION_7_8],
        ['other', 'not a candidate in the primary of more than one party', STATEMENT],
      ]);
      for (const item of eligibility) {
        const row = only(precinctRows.filter((r) => r.value === item.value));
        expect(item.quote).toBe(row.quote);
      }
    }

    // Cook (17031): the ward or township committeeperson's rows, the same way.
    const cookRows = entry(committee, 'ward-or-township-committeeperson').eligibility;
    const cook = only(
      officesOf(merged, 'party:IL:17031:democratic').filter((o) =>
        o.title.endsWith('Ward or Township Committeeperson'),
      ),
    );
    expect(cook.office_type_id).toBe('party-committee');
    const cookEligibility = cook.eligibility ?? [];
    expect(cookEligibility.map((e) => [e.kind, e.value])).toEqual([
      ['residency', 'resident of the ward'],
      ['residency', 'resident of the township or part of a township outside Chicago'],
      ['registered_voter', 'qualified voter where the candidate resides'],
      ['party_member', 'qualified primary voter of the party'],
      ['other', 'not ineligible to vote because of a felony conviction'],
      ['other', 'not a candidate in the primary of more than one party'],
    ]);
    for (const item of cookEligibility) {
      const row = only(cookRows.filter((r) => r.value === item.value));
      expect([item.quote, item.source_url]).toEqual([row.quote, row.source_url]);
    }
  });
});
