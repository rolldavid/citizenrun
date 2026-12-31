// Alabama's party family (D-950, D-951) checked as its own fragment, before the state's folder has
// state.yaml: the fragment checked alone and merged with the fixture sections, validated with the
// family's rules part, and expanded over the captured county rows of Elmore (01051) and Madison
// (01089). Every expected value is written by hand from data/templates/al/party.yaml, Ala. Code
// §§ 17-13-5(a) and 17-13-45 and the published dates the part's fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import { alPartyPart } from '@citizenrun/rules/states/al/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'al', 'party');
const ELMORE_DEMOCRATIC = 'party:AL:01051:democratic';
const ELMORE_REPUBLICAN = 'party:AL:01051:republican';
const MADISON_DEMOCRATIC = 'party:AL:01089:democratic';
const MADISON_REPUBLICAN = 'party:AL:01089:republican';
const PARTY_JURISDICTIONS = [
  ELMORE_DEMOCRATIC,
  ELMORE_REPUBLICAN,
  MADISON_DEMOCRATIC,
  MADISON_REPUBLICAN,
];

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'al', 'party.yaml');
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
      alPartyPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      alPartyPart.trackSets,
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
    state: 'AL',
    holidays: (year) => ({ state: 'AL', year, holidays: [] }),
    parts: [alPartyPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'al-party-'));
  const templatePath = join(dir, 'al.yaml');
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

describe('Alabama party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'AL' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the part (validator rules 1 to 10).
    const validated = validateTemplateText(fragment.text, {
      state: 'AL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the part's, and each of the part's ids is named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['county-executive-committee-member', 'al_party_committee', 'al_party_committee'],
      ['state-executive-committee-member', 'al_party_committee', 'al_party_committee'],
    ]);
    for (const id of [...alPartyPart.schedules, ...alPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it('the committees are chosen on the gubernatorial primary ballot', () => {
    const committee = fragment.template.party_committee;
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('Ala. Code § 17-13-45');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('Ala. Code § 17-13-44');
    // No source read states a term: "not known yet".
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    // Each committee sets its own seats per county (places, districts, at large), so each entry
    // is a placeholder (validator rule 3).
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
      expect([office.term_years, office.term_start]).toEqual([null, null]);
      expect([office.pay, office.pay_range, office.benefits]).toEqual([
        { local: true },
        null,
        null,
      ]);
      expect(office.partisan?.value).toBe(true);
      expect(office.partisan?.source_url).toMatch(
        /^https:\/\/www\.sos\.alabama\.gov\/sites\/default\/files\/sample-ballots\/2026\/pri\//,
      );
      expect(office.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['other', 'Ala. Code § 17-13-7(a)'],
      ]);
    }
  });

  it('the fragment names the 2026 committee contests and their tracks', () => {
    for (const key of PARTY_KEYS) {
      const office = entry(key);
      const ref = {
        state: 'AL',
        templateKey: office.key,
        officeTypeId: office.office_type,
        jurisdictionKind: 'party' as const,
        countyGeoid: '01051',
        partisan: true,
        schedule: office.schedule,
        trackSet: office.track_set,
        staggerGroup: null,
        termYears: null,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      };
      const contests = rules.contests({ office: ref, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-05-19', 'primary', 'democratic'],
        ['2026-05-19', 'primary', 'republican'],
      ]);
      const [democratic] = contests;
      if (democratic === undefined) {
        throw new Error('no 2026 contest');
      }
      const tracks = rules.filingTracks({ office: ref, contest: democratic });
      expect(
        tracks.map((t) => [
          t.track,
          t.opensOn?.value ?? null,
          t.closesOn.value,
          t.closesTime?.value,
        ]),
      ).toEqual([['party_primary', null, '2026-01-23', '17:00']]);
      // The presidential primary of 2024 elects no committee.
      expect(rules.contests({ office: ref, year: 2024 })).toEqual([]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      [ELMORE_DEMOCRATIC, 'Elmore County Democratic Party'],
      [ELMORE_REPUBLICAN, 'Elmore County Republican Party'],
      [MADISON_DEMOCRATIC, 'Madison County Democratic Party'],
      [MADISON_REPUBLICAN, 'Madison County Republican Party'],
      ['party:AL:state:democratic', 'Alabama Democratic Party'],
      ['party:AL:state:republican', 'Alabama Republican Party'],
    ]);
    // Each county party gets one office of each committee entry, of one seat (the committee sets
    // its seats, § 17-13-44), chosen on the primary ballot (§ 17-13-45), with no term any source
    // states, on the county party's own district.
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
          null,
          'primary_ballot',
          `county_approx:${key ?? ''}`,
        ],
        [
          `${name ?? ''} State Executive Committee Member`,
          'party-committee',
          1,
          null,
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

  it('the committees are elected at the 19 May 2026 primary', () => {
    // The window from 15 January 2026 holds the gubernatorial primary of 19 May 2026 (the Tuesday
    // before Memorial Day, Act 2025-283); the next gubernatorial primary, 2030's, is past it.
    for (const key of PARTY_JURISDICTIONS) {
      const party = key.split(':')[3] ?? '';
      const offices = officesOf(run, key);
      expect(offices).toHaveLength(2);
      for (const office of offices) {
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          office.title,
        ).toEqual([['2026-05-19', 'primary', party]]);
      }
    }
  });

  it('a committee candidate files the declaration with the party by 5 PM on 23 January 2026', () => {
    // § 17-13-45: "in the same manner and within the same time" as public office; § 17-13-5(a): by
    // 5 PM on the 116th day before the primary. The party opens its own period and sets its fee
    // (§ 17-13-47), so neither is given.
    const office = only(
      officesOf(run, MADISON_REPUBLICAN).filter(
        (o) => o.title === 'Madison County Republican Party Executive Committee Member',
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
    ).toEqual([['party_primary', null, '2026-01-23', '17:00', null]]);
  });
});

describe('Alabama statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Elmore and Madison.
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'al');
  const HANDBOOK =
    'https://alaleg.gov/files/pdf/lsa/ALI/election_handbook/Elect_Hndbk_20th_edition/chapters/law-institute-final-chapter-2.pdf';
  const QUALIFICATIONS =
    'The state committee of each political party may fix the political or other qualifications of its own members and may determine who is qualified to be a candidate or to vote in the primary.';
  const ROW = 'qualifications fixed by the party’s state executive committee';
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'AL',
      officeTypeIds,
      powerIds,
      rules: alRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: alRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(merged.party_committee).toEqual(fragment.template.party_committee);
    // Title 17, chapter 13 fixes no term and no day a committee member's term begins (§§ 17-13-42
    // to 17-13-50), and its only qualification of a committee member is the party's own
    // (§ 17-13-7(a)): one `other` row on each entry and no `term_start`.
    expect(
      merged.party_committee.offices.map((o) => [
        o.key,
        o.term_start,
        o.term_years,
        o.eligibility.map((row) => [row.kind, row.value, row.source_url, row.quote, row.citation]),
        o.job_restrictions,
      ]),
    ).toEqual(
      PARTY_KEYS.map((key) => [
        key,
        null,
        null,
        [['other', ROW, HANDBOOK, QUALIFICATIONS, 'Ala. Code § 17-13-7(a)']],
        [],
      ]),
    );
    expect(
      mergedRun.template.template.party_committee.offices.map((o) => [o.key, o.term_start]),
    ).toEqual(PARTY_KEYS.map((key) => [key, null]));

    // Each saved county's party offices carry the entry's row, which replaces every common row of
    // its kind (the Constitution's § 60 row among them). The harness grounds nothing, so the row is
    // low.
    expect(merged.eligibility_common.some((row) => row.kind === 'other')).toBe(true);
    for (const key of PARTY_JURISDICTIONS) {
      const offices = officesOf(mergedRun, key);
      expect(
        offices.map((o) => [o.office_type_id, o.term_years]),
        key,
      ).toEqual([
        ['party-committee', null],
        ['party-committee', null],
      ]);
      for (const office of offices) {
        expect(
          (office.eligibility ?? []).filter((row) => row.kind === 'other'),
          office.title,
        ).toEqual([
          {
            kind: 'other',
            value: ROW,
            quote: QUALIFICATIONS,
            source_url: HANDBOOK,
            confidence: 'low',
          },
        ]);
      }
    }
  });
});
