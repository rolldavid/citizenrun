// West Virginia's party family (D-950, D-951) checked as its own fragment, before the state's folder
// has state.yaml: the fragment checked alone and merged with the fixture sections, validated with the
// family's rules part, and expanded over the captured county rows of Kanawha (54039) and Wirt (54105).
// Every expected value is written by hand from data/templates/wv/party.yaml, W. Va. Code § 3-1-9 and
// the published dates the part's fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wvRules } from '@citizenrun/rules/states/wv';
import { wvPartyPart } from '@citizenrun/rules/states/wv/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'party');
const KANAWHA_DEMOCRATIC = 'party:WV:54039:democratic';
const KANAWHA_REPUBLICAN = 'party:WV:54039:republican';
const WIRT_DEMOCRATIC = 'party:WV:54105:democratic';
const WIRT_REPUBLICAN = 'party:WV:54105:republican';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wv');
const PARTY_KEYS = ['county-executive-committee-member', 'state-executive-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature
 * and the federal block), which the part does not export: a stand-in part gives them no contest and
 * no track, so the merged fragment validates with the family's part.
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
      wvPartyPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      wvPartyPart.trackSets,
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
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'WV',
    holidays: (year) => ({ state: 'WV', year, holidays: [] }),
    parts: [wvPartyPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'wv-party-'));
  const templatePath = join(dir, 'wv.yaml');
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
  await rm(dir, { recursive: true, force: true });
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

describe('West Virginia party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'WV' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the part (validator rules 1 to 10).
    const validated = validateTemplateText(fragment.text, {
      state: 'WV',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the part's, and each of the part's ids is named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['county-executive-committee-member', 'wv_party_committee', 'wv_party_committee'],
      ['state-executive-committee-member', 'wv_party_committee', 'wv_party_committee'],
    ]);
    for (const id of [...wvPartyPart.schedules, ...wvPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it('the committees are chosen on the primary ballot every fourth year', () => {
    const committee = fragment.template.party_committee;
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('W. Va. Code § 3-1-9(a)');
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('W. Va. Code § 3-1-9(c)');
    expect(committee.term_years?.value).toBe(4);
    expect(committee.term_years?.citation).toBe('W. Va. Code § 3-1-9(f)');
    expect(committee.parties).toEqual(['democratic', 'republican']);
    // A county party's seats on either committee are counted by districts no entry states, so
    // each entry is a placeholder (08 section 5.6 rule 2; validator rule 3).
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
      ]).toEqual(['at_large', null, null, null, null, []]);
      expect(office.office_type).toBe('party-committee');
      expect(office.term_start?.value).toEqual({
        month: 7,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
      expect([office.pay, office.pay_range, office.benefits]).toEqual([
        {
          kind: 'none',
          amount_cents: 0,
          period: 'year',
          source_url: 'https://sos.wv.gov/media/468/download?inline',
          quote: key.startsWith('state')
            ? 'STATE EXECUTIVE COMMITTEE Term: 4 years Minimum Age: N/A Salary: No Salary'
            : 'COUNTY EXECUTIVE COMMITTEE Term: 4 years Minimum Age: N/A Salary: No Salary',
          citation: '2026 Running for Office Guide (West Virginia Secretary of State), p. 25',
        },
        null,
        null,
      ]);
      expect(office.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['residency', 'W. Va. Code § 3-1-9(f)'],
        ['other', key.startsWith('state') ? 'W. Va. Code § 3-1-9(a)' : 'W. Va. Code § 3-1-9(c)'],
        ['registered_voter', 'W. Va. Code § 3-5-7(d)(4)'],
        ['party_member', 'W. Va. Code § 3-5-7(d)(6)'],
      ]);
    }
  });

  it('the fragment names the 2026 committee contests and their tracks', () => {
    // The part on the fragment's own entries: the 12 May 2026 primary, one contest per party.
    for (const key of PARTY_KEYS) {
      const office = entry(key);
      const ref = {
        state: 'WV',
        templateKey: office.key,
        officeTypeId: office.office_type,
        jurisdictionKind: 'party' as const,
        countyGeoid: '54039',
        partisan: true,
        schedule: office.schedule,
        trackSet: office.track_set,
        staggerGroup: null,
        termYears: 4,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      };
      const contests = rules.contests({ office: ref, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-05-12', 'primary', 'democratic'],
        ['2026-05-12', 'primary', 'republican'],
      ]);
      const [democratic] = contests;
      if (democratic === undefined) {
        throw new Error('no 2026 contest');
      }
      const tracks = rules.filingTracks({ office: ref, contest: democratic });
      expect(tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
        ['party_primary', '2026-01-12', '2026-01-31'],
        ['write_in', null, '2026-03-24'],
      ]);
      expect(rules.contests({ office: ref, year: 2024 })).toEqual([]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      [KANAWHA_DEMOCRATIC, 'Kanawha County Democratic Party'],
      [KANAWHA_REPUBLICAN, 'Kanawha County Republican Party'],
      [WIRT_DEMOCRATIC, 'Wirt County Democratic Party'],
      [WIRT_REPUBLICAN, 'Wirt County Republican Party'],
      ['party:WV:state:democratic', 'West Virginia Democratic Party'],
      ['party:WV:state:republican', 'West Virginia Republican Party'],
    ]);
    // Each county party gets one office of each committee entry, of one seat (the seats per
    // district are counted by districts no entry states), chosen on the primary ballot (§ 3-1-9(a))
    // for four years (§ 3-1-9(f)), on the county party's own district.
    for (const [key, name] of parties.filter(([k]) => !(k ?? '').includes(':state:'))) {
      const view = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
        ])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
      expect(view, key).toEqual([
        [
          `${name ?? ''} Executive Committee Member`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} State Executive Committee Member`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const partyRefs = run.expand.officeRefs.filter(
      (r) => r.jurisdiction_kind === 'party' && !r.jurisdiction_key.includes(':state:'),
    );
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

  it('the committees are elected at the 12 May 2026 primary', () => {
    // The window from 15 January 2026 holds the primary of 12 May 2026 (the second Tuesday in
    // May, § 3-5-1); the committees are elected every fourth year (§ 3-1-9(a), (c)), so the next,
    // 2030's, is past the window.
    for (const key of [KANAWHA_DEMOCRATIC, KANAWHA_REPUBLICAN, WIRT_DEMOCRATIC, WIRT_REPUBLICAN]) {
      const party = key.split(':')[3] ?? '';
      const offices = officesOf(run, key);
      expect(offices).toHaveLength(2);
      for (const office of offices) {
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          office.title,
        ).toEqual([['2026-05-12', 'primary', party]]);
      }
    }
  });

  it('a county committee candidate files the certificate from 12 to 31 January 2026', () => {
    // § 3-5-7(c): the second Monday to the last Saturday in January, the county clerk's office open
    // until noon that Saturday; a county executive committee candidate pays $10 (§ 3-5-8); the
    // write-in certificate by the forty-ninth day before the election, 24 March (§ 3-6-4a(c)(1)),
    // with no fee (the 2026 Running for Office Guide: "Write-in candidates are not required to pay a
    // filing fee or collect signatures.").
    const office = only(
      officesOf(run, WIRT_REPUBLICAN).filter(
        (o) => o.title === 'Wirt County Republican Party Executive Committee Member',
      ),
    );
    const election = only(electionsOf(run, office.slug));
    expect(
      tracksOf(run, election.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
      ]),
    ).toEqual([
      ['party_primary', '2026-01-12', '2026-01-31', '12:00', 1000],
      ['write_in', null, '2026-03-24', null, 0],
    ]);
  });
});

describe('West Virginia statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Kanawha and Wirt.
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;
  let fragmentCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'wv') as { party_committee: PartyCommittee })
      .party_committee;
    fragmentCommittee = (
      parseYaml(await readFile(FRAGMENT, 'utf8'), 'wv/party.yaml') as {
        party_committee: PartyCommittee;
      }
    ).party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: wvRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(fragmentCommittee);
    // O-D: a member's term begins on 1 July after the primary (§ 3-1-9(f)).
    const normalised = merged.template.template.party_committee;
    const julyFirst = { month: 7, day: 1, nth_weekday: null, year_offset: 0 };
    expect(
      normalised.offices.map((o) => [o.key, o.term_start?.value, o.term_start?.citation]),
    ).toEqual([
      ['county-executive-committee-member', julyFirst, 'W. Va. Code § 3-1-9(f)'],
      ['state-executive-committee-member', julyFirst, 'W. Va. Code § 3-1-9(f)'],
    ]);
    // The harness grounds nothing, so every template quote is low here (PIPE-templates step 5).
    const committees = 'https://code.wvlegislature.gov/3-1-9/';
    const announcement = 'https://code.wvlegislature.gov/3-5-7/';
    const residence =
      'All members of executive committees, selected for each political division as herein provided, shall reside within the county or district from which chosen.';
    const voter =
      'The county of residence and a statement that the candidate is a legally qualified voter of that county';
    const member =
      'For partisan elections, the name of the candidate’s political party on the date the certificate of announcement is submitted and a statement that the candidate: (A) Is a member of and is affiliated with that political party as evidenced by the candidate’s current registration as a voter affiliated with that party; and (B) has not been registered as a voter affiliated with any other political party for a period of 60 days before the date of filing the announcement';
    const county =
      'At the same time the voters of the county in each magisterial district or executive committee district, as the case may be, shall elect one male and one female member of the party’s county executive committee except that in counties having three executive committee districts, there shall be elected two male and two female members of the party’s executive committee from each magisterial or executive committee district.';
    const state =
      'Every fourth year at the primary election, the voters of each political party in each state senatorial district shall elect four members consisting of two male members and two female members of the state executive committee of the party. In state senatorial districts containing two or more counties, not more than two elected committee members shall be residents of the same county';
    // Ordered by kind; the entry's own `other` row replaces the state's common one.
    const rows = (where: string, other: { value: string; quote: string }) => [
      {
        kind: 'residency',
        value: where,
        quote: residence,
        source_url: committees,
        confidence: 'low',
      },
      {
        kind: 'registered_voter',
        value: 'a legally qualified voter of the county of residence',
        quote: voter,
        source_url: announcement,
        confidence: 'low',
      },
      {
        kind: 'party_member',
        value:
          'registered as affiliated with the party, and with no other party for the 60 days before filing',
        quote: member,
        source_url: announcement,
        confidence: 'low',
      },
      { kind: 'other', ...other, source_url: committees, confidence: 'low' },
    ];
    for (const key of [KANAWHA_DEMOCRATIC, KANAWHA_REPUBLICAN, WIRT_DEMOCRATIC, WIRT_REPUBLICAN]) {
      const offices = officesOf(merged, key);
      expect(offices, key).toHaveLength(2);
      const countyOffice = only(offices.filter((o) => !o.title.includes('State Executive')));
      const stateOffice = only(offices.filter((o) => o.title.includes('State Executive')));
      expect([countyOffice.office_type_id, countyOffice.term_years], key).toEqual([
        'party-committee',
        4,
      ]);
      expect([stateOffice.office_type_id, stateOffice.term_years], key).toEqual([
        'party-committee',
        4,
      ]);
      expect(countyOffice.eligibility, key).toEqual(
        rows('resides in the magisterial or executive committee district from which chosen', {
          value:
            'each district elects one man and one woman, or two men and two women in a county with three districts',
          quote: county,
        }),
      );
      expect(stateOffice.eligibility, key).toEqual(
        rows('resides in the senatorial district from which chosen', {
          value:
            'each senatorial district elects two men and two women, at most two of them residents of one county',
          quote: state,
        }),
      );
    }
  });
});
