// Tennessee's party family (D-950, D-951) checked as its own fragment, before the state's folder has
// state.yaml: the fragment checked alone, and the state executive committee expanded over the
// captured county rows of Davidson (47037) and Moore (47127) with the family's rules part. Every
// expected value is written by hand from data/templates/tn/party.yaml, the part and the published
// key dates its fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { tnRules } from '@citizenrun/rules/states/tn';
import { tnPartyPart } from '@citizenrun/rules/states/tn/party';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'party.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'party');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'tn');
const PARTY_KEYS = ['state-executive-committeeman', 'state-executive-committeewoman'];

const DAVIDSON_DEMOCRATIC = 'party:TN:47037:democratic';
const DAVIDSON_REPUBLICAN = 'party:TN:47037:republican';
const MOORE_DEMOCRATIC = 'party:TN:47127:democratic';
const MOORE_REPUBLICAN = 'party:TN:47127:republican';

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
      tnPartyPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      tnPartyPart.trackSets,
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
    state: 'TN',
    holidays: (year) => ({ state: 'TN', year, holidays: [] }),
    parts: [tnPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'tn-party-'));
  const templatePath = join(scratch, 'tn.yaml');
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

function entry(key: string): OfficeEntry {
  return only(fragment.template.party_committee.offices.filter((office) => office.key === key));
}

describe('Tennessee party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'TN' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the part (validator rules 1 to 10).
    const validated = validateTemplateText(fragment.text, {
      state: 'TN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the part's, and each of the part's ids is named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['state-executive-committeeman', 'tn_party_state_executive_committee', 'tn_party_primary'],
      ['state-executive-committeewoman', 'tn_party_state_executive_committee', 'tn_party_primary'],
      ['county-chair', 'tn_party_county_chair', 'tn_party_no_filing'],
    ]);
    for (const id of [...tnPartyPart.schedules, ...tnPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it('the committee is chosen on the primary ballot by senatorial district', () => {
    const committee = fragment.template.party_committee;
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('Tenn. Code Ann. 2-13-103');
    expect(committee.unit).toBe('district');
    expect(committee.term_years?.value).toBe(4);
    expect(committee.parties).toEqual(['democratic', 'republican']);
    // One committeeman and one committeewoman per senatorial district: a county party votes on as
    // many as the districts reaching into the county, so each entry is a placeholder (5.6 rule 2).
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
      expect(office.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['party_member', 'Tenn. Code Ann. 2-13-104'],
        ['other', 'Tenn. Code Ann. 2-13-103'],
        ['other', 'Tenn. Code Ann. 8-18-101'],
      ]);
    }
    expect(entry('state-executive-committeeman').eligibility[1]?.value).toBe('a man');
    expect(entry('state-executive-committeewoman').eligibility[1]?.value).toBe('a woman');
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      [DAVIDSON_DEMOCRATIC, 'Davidson County Democratic Party'],
      [DAVIDSON_REPUBLICAN, 'Davidson County Republican Party'],
      [MOORE_DEMOCRATIC, 'Moore County Democratic Party'],
      [MOORE_REPUBLICAN, 'Moore County Republican Party'],
      ['party:TN:state:democratic', 'Tennessee Democratic Party'],
      ['party:TN:state:republican', 'Tennessee Republican Party'],
    ]);
    // An entry with no count gives each county party one office of one seat (PIPE-expand step 6).
    for (const [key, name] of parties.filter(([k]) => !(k ?? '').includes(':state:'))) {
      const view = officesOf(run, key ?? '').map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
      ]);
      expect(view, key).toEqual([
        [
          `${name ?? ''} County Chair`,
          'party-committee',
          1,
          null,
          null,
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} State Executive Committeeman`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} State Executive Committeewoman`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    // The family's county-party offices only, with no pay and no filing value on the office itself.
    const partyRefs = run.expand.officeRefs.filter(
      (r) => r.jurisdiction_kind === 'party' && !r.jurisdiction_key.includes(':state:'),
    );
    expect([...new Set(partyRefs.map((r) => r.template_key))].sort()).toEqual([
      'county-chair',
      ...PARTY_KEYS,
    ]);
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

  it("the committee is elected at the 2026 August primary, the Governor's", () => {
    // Window from 15 January 2026: the primary of Thursday 6 August 2026 (the Division's 2026 key
    // dates); the next is 2030's, past the window.
    for (const key of [
      DAVIDSON_DEMOCRATIC,
      DAVIDSON_REPUBLICAN,
      MOORE_DEMOCRATIC,
      MOORE_REPUBLICAN,
    ]) {
      const party = key.split(':')[3] ?? '';
      for (const office of officesOf(run, key)) {
        const expected = office.title.endsWith(' County Chair')
          ? []
          : [['2026-08-06', 'primary', party]];
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          office.title,
        ).toEqual(expected);
      }
    }
  });

  it('a committee candidate qualifies by petition by noon on 10 March 2026', () => {
    // The 2026 key dates: "Tuesday, March 10, 2026,12:00 Noon"; 25 signers and no fee (Hamilton
    // County's guide); filed in the county of residence (Montgomery County's guidelines).
    const office = officesOf(run, MOORE_REPUBLICAN).find((o) =>
      o.title.endsWith('State Executive Committeewoman'),
    );
    const election = only(electionsOf(run, office?.slug ?? ''));
    expect(
      tracksOf(run, election.source_key).map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.signatures,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'party_primary',
        '2026-03-10',
        '12:00',
        0,
        25,
        "the county election commission of the candidate's county of residence, with a certified copy in each other county of the senatorial district",
      ],
    ]);
  });
});

describe('Tennessee statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Davidson and Moore.
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;
  let fragmentCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'tn') as { party_committee: PartyCommittee })
      .party_committee;
    fragmentCommittee = (
      parseYaml(await readFile(FRAGMENT, 'utf8'), 'tn/party.yaml') as {
        party_committee: PartyCommittee;
      }
    ).party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: tnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(fragmentCommittee);
    // O-D: no source read fixes the day a committee member's term begins.
    const normalised = merged.template.template.party_committee;
    expect(normalised.offices.map((o) => [o.key, o.term_start, o.term_years?.value])).toEqual([
      ['state-executive-committeeman', null, 4],
      ['state-executive-committeewoman', null, 4],
      ['county-chair', null, undefined],
    ]);
    // The harness grounds nothing, so every template quote is low here (PIPE-templates step 5).
    const guide =
      'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';
    const qualifications =
      'https://elect.hamiltontn.gov/Portals/12/Candidate/12%20Qualifications%20for%20Office%20Updated%202017.pdf';
    const general =
      'All persons 18 years of age who are US and TN citizens and have met the residency period required are qualified to hold office';
    const seats =
      "In each party's primary, its voters in each senatorial district shall elect one (1) man and one (1) woman as members of the state executive committee.";
    const rows = (who: string) => [
      // Tenn. Code Ann. 8-18-101's age, from the state's common rules.
      { kind: 'min_age', value: '18', quote: general, source_url: guide, confidence: 'low' },
      {
        kind: 'party_member',
        value: 'a bona fide member of the political party whose election the candidate seeks',
        quote:
          'T.C.A. § 2-13-104 dictates that all candidates for the general assembly and state executive committee must be bona fide members of the political party whose election they seek',
        source_url: guide,
        confidence: 'low',
      },
      { kind: 'other', value: who, quote: seats, source_url: qualifications, confidence: 'low' },
      // The entry's own citizenship row: its `other` rows replace the common one.
      {
        kind: 'other',
        value: 'United States and Tennessee citizen',
        quote: general,
        source_url: guide,
        confidence: 'low',
      },
    ];
    for (const key of [
      DAVIDSON_DEMOCRATIC,
      DAVIDSON_REPUBLICAN,
      MOORE_DEMOCRATIC,
      MOORE_REPUBLICAN,
    ]) {
      const offices = officesOf(merged, key);
      expect(
        offices.map((o) => [o.office_type_id, o.term_years]),
        key,
      ).toEqual([
        ['party-committee', null],
        ['party-committee', 4],
        ['party-committee', 4],
      ]);
      expect(offices[1]?.eligibility, key).toEqual(rows('a man'));
      expect(offices[2]?.eligibility, key).toEqual(rows('a woman'));
    }
  });
});
