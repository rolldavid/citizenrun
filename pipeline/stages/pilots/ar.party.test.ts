// Arkansas's party family (D-950, D-951) checked as its own fragment, before the state's folder has
// state.yaml: the fragment checked alone and merged with the fixture sections, validated with the
// family's rules part, and expanded over the captured county rows of Calhoun (05013) and Pulaski
// (05119). Every expected value is written by hand from data/templates/ar/party.yaml, Ark. Code
// §§ 7-3-104 and 7-7-203 and the published dates the part's fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { arRules } from '@citizenrun/rules/states/ar';
import { arPartyPart } from '@citizenrun/rules/states/ar/party';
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

const TODAY = '2025-10-15';
const NOW = new Date('2025-10-15T12:00:00.000Z');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar', 'party');
const CALHOUN_DEMOCRATIC = 'party:AR:05013:democratic';
const CALHOUN_REPUBLICAN = 'party:AR:05013:republican';
const PULASKI_DEMOCRATIC = 'party:AR:05119:democratic';
const PULASKI_REPUBLICAN = 'party:AR:05119:republican';
const PARTY_JURISDICTIONS = [
  CALHOUN_DEMOCRATIC,
  CALHOUN_REPUBLICAN,
  PULASKI_DEMOCRATIC,
  PULASKI_REPUBLICAN,
];

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ar');
const PARTY_KEY = 'county-committee-member';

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
      arPartyPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      arPartyPart.trackSets,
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
    state: 'AR',
    holidays: (year) => ({ state: 'AR', year, holidays: [] }),
    parts: [arPartyPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'ar-party-'));
  const templatePath = join(dir, 'ar.yaml');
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

describe('Arkansas party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'AR' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the part (validator rules 1 to 10).
    const validated = validateTemplateText(fragment.text, {
      state: 'AR',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the part's, and each of the part's ids is named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      [PARTY_KEY, 'ar_party_committee', 'ar_party_committee'],
    ]);
    for (const id of [...arPartyPart.schedules, ...arPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it('the county committees are chosen on the primary ballot', () => {
    const committee = fragment.template.party_committee;
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('Ark. Code § 7-3-104(a)(2)(B)');
    expect(committee.selection.source_url).toBe(
      'https://sbec.arkansas.gov/wp-content/uploads/2026-CBEC-Manual.pdf',
    );
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe(
      'Ark. Code § 7-3-104(a)(1), as amended by Act 648 of 2019',
    );
    // No source read states a term: "not known yet".
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    // Each party's rules set the seats per precinct, township or ward, so the entry is a
    // placeholder (validator rule 3).
    const office = entry(PARTY_KEY);
    expect(office.placeholder).toBe(true);
    expect([
      office.seats.arrangement,
      office.seats.count,
      office.seats.district_count,
      office.seats.label_pattern,
      office.body_size,
      office.stagger,
    ]).toEqual(['at_large', null, null, null, null, []]);
    expect(office.office_type).toBe('party-precinct-committee');
    expect([office.term_years, office.term_start]).toEqual([null, null]);
    expect([office.pay, office.pay_range, office.benefits]).toEqual([{ local: true }, null, null]);
    expect(office.partisan?.value).toBe(true);
    expect(office.partisan?.source_url).toBe(
      'https://sbec.arkansas.gov/wp-content/uploads/2024_CBEC_Manual_FINAL.pdf',
    );
    expect(office.eligibility).toEqual([]);
  });

  it('the fragment names the 2026 committee contests and their track', () => {
    const office = entry(PARTY_KEY);
    const ref = {
      state: 'AR',
      templateKey: office.key,
      officeTypeId: office.office_type,
      jurisdictionKind: 'party' as const,
      countyGeoid: '05119',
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
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-03-03', 'primary', 'democratic', true],
      ['2026-03-03', 'primary', 'republican', true],
    ]);
    const [democratic] = contests;
    if (democratic === undefined) {
      throw new Error('no 2026 contest');
    }
    const tracks = rules.filingTracks({ office: ref, contest: democratic });
    // With no holiday list the eighth day, Tuesday 11 November 2025, does not move.
    expect(
      tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value, t.closesTime?.value]),
    ).toEqual([['party_primary', '2025-11-03', '2025-11-11', '12:00']]);
    // An odd year holds no primary.
    expect(rules.contests({ office: ref, year: 2027 })).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual([
      [CALHOUN_DEMOCRATIC, 'Calhoun County Democratic Party'],
      [CALHOUN_REPUBLICAN, 'Calhoun County Republican Party'],
      [PULASKI_DEMOCRATIC, 'Pulaski County Democratic Party'],
      [PULASKI_REPUBLICAN, 'Pulaski County Republican Party'],
    ]);
    // Each county party gets one placeholder office of the committee entry, of one seat (the party
    // sets the seats, § 7-3-104(a)(1)), chosen on the primary ballot (§ 7-3-104(a)(2)), with no term
    // any source states, on the county party's own district.
    for (const [key, name] of parties) {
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
          `${name ?? ''} County Committee Member`,
          'party-precinct-committee',
          1,
          null,
          'primary_ballot',
          `county_approx:${key ?? ''}`,
        ],
      ]);
    }
    const partyRefs = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyRefs.map((r) => r.template_key))]).toEqual([PARTY_KEY]);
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

  it('the committees are elected at the preferential primaries of 2026 and 2028', () => {
    // From 15 October 2025 the window holds the preferential primaries of 3 March 2026 and 7 March
    // 2028 (the first Tuesday after the first Monday in March, Act 405 of 2025), each of the
    // office's own party.
    for (const key of PARTY_JURISDICTIONS) {
      const party = key.split(':')[3] ?? '';
      const office = only(officesOf(run, key));
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([
        ['2026-03-03', 'primary', party],
        ['2028-03-07', 'primary', party],
      ]);
    }
  });

  it('a committee candidate files with the party from noon on 3 November to noon on 11 November 2025', () => {
    // § 7-7-203(c)(1) as amended by Act 405 of 2025; the expansion's empty holiday list leaves
    // Veterans Day unmoved (the part's test moves it with the federal list). The county committee
    // sets the fee (§ 7-7-301(a)), so none is given.
    const office = only(officesOf(run, PULASKI_REPUBLICAN));
    const election = electionsOf(run, office.slug)[0];
    if (election === undefined) {
      throw new Error('no election');
    }
    expect(
      tracksOf(run, election.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
      ]),
    ).toEqual([['party_primary', '2025-11-03', '2025-11-11', '12:00', null]]);
  });
});

describe('Arkansas statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Calhoun and Pulaski.
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;
  let fragmentCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'ar') as { party_committee: PartyCommittee })
      .party_committee;
    fragmentCommittee = (
      parseYaml(await readFile(FRAGMENT, 'utf8'), 'ar/party.yaml') as {
        party_committee: PartyCommittee;
      }
    ).party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: arRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(fragmentCommittee);
    // O-D: Ark. Code § 7-3-104 (Act 222 of 2007, (a)(1) as Act 648 of 2019 amends it) fixes no day
    // a county committee member's term begins and states no term, so both stay "not known yet".
    const normalised = merged.template.template.party_committee;
    expect(
      normalised.offices.map((o) => [o.key, o.term_start, o.term_years, o.eligibility]),
    ).toEqual([[PARTY_KEY, null, null, []]]);
    expect(normalised.term_years).toBeNull();
    // The election code states no qualification for the seat, so the entry writes no eligibility
    // row and each office carries only the state's common rules (statewide fragment), unchanged.
    // The harness grounds nothing, so every template quote is low here (PIPE-templates step 5).
    const handbook =
      'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';
    const common = [
      {
        kind: 'registered_voter',
        value: 'registered to vote',
        quote: 'Must be lawfully registered to vote Article 3, §1',
        source_url: handbook,
        confidence: 'low',
      },
      {
        kind: 'other',
        value: 'has the qualifications of an elector',
        quote: 'Must possess the qualifications of an elector Article 19, §3',
        source_url: handbook,
        confidence: 'low',
      },
      {
        kind: 'other',
        value:
          'never convicted of fraud, embezzlement of public money, bribery, forgery or other infamous crime',
        quote:
          'Must never have been convicted of fraud, embezzlement of public money, bribery, forgery, or other infamous crime Article 3 § 6; Article 5 § 9',
        source_url: handbook,
        confidence: 'low',
      },
    ];
    for (const key of PARTY_JURISDICTIONS) {
      const office = only(officesOf(merged, key));
      expect([office.office_type_id, office.term_years, office.seats], key).toEqual([
        'party-precinct-committee',
        null,
        1,
      ]);
      expect(office.eligibility, key).toEqual(common);
    }
  });
});
