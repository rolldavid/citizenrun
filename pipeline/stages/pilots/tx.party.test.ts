// Texas's party family (county and precinct chairs) checked as its own fragment. Every expected
// value below is written by hand from data/templates/tx/party.yaml, the Election Code sections it
// cites and the Secretary of State's 2026 and 2028 primary calendars that the rules fixtures
// reproduce (packages/rules/src/__fixtures__/tx/party/).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txRules } from '@citizenrun/rules/states/tx';
import { txBaseRules } from '@citizenrun/rules/states/tx/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { PartyCommitteeSchema, StateTemplateSchema } from '../../templates/schema.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tx', 'party');

const CH171 = 'https://tcss.legis.texas.gov/resources/EL/htm/EL.171.htm';

const TRAVIS_DEMOCRATIC = 'party:TX:48453:democratic';
const TRAVIS_REPUBLICAN = 'party:TX:48453:republican';
const HAYS_DEMOCRATIC = 'party:TX:48209:democratic';
const HAYS_REPUBLICAN = 'party:TX:48209:republican';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template that the base
 * module does not export (the township type's), declared with no contest and no track so the
 * stubbed template validates; this family asserts on none of their offices.
 */
const STUB_PART: StateRulesPart = {
  family: 'stub',
  schedules: ['tx_local_odd'],
  trackSets: ['tx_nonpartisan'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
/** The base module, which exports the party ids the fragment names (D-951 item 5). */
const rules: StateRules = composeStateRules({
  state: 'TX',
  holidays: (year) => txBaseRules.holidays(year),
  base: txBaseRules,
  parts: [STUB_PART],
});

let fragmentText: string;
let fragment: { party_committee: PartyCommittee };
let units: PilotUnits;
let run: PilotRun;
let tempDir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = parseYaml(fragmentText, 'party.yaml') as typeof fragment;
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tempDir = await mkdtemp(join(tmpdir(), 'tx-party-'));
  const templatePath = join(tempDir, 'tx.yaml');
  await writeFile(templatePath, whole.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 60_000);

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function partyOffices(jurisdictionKey: string): [string, string, number, string | null][] {
  return officesOf(run, jurisdictionKey).map((o): [string, string, number, string | null] => [
    o.title,
    o.office_type_id,
    o.seats,
    o.party_selection,
  ]);
}

function officeOf(jurisdictionKey: string, officeTypeId: string) {
  const office = officesOf(run, jurisdictionKey).find((o) => o.office_type_id === officeTypeId);
  if (office === undefined) {
    throw new Error(`no ${officeTypeId} office in ${jurisdictionKey}`);
  }
  return office;
}

describe('Texas party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'TX' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the block keeps the milestone 2 keys and ids, elected at the primary', () => {
    const block = fragment.party_committee;
    expect(block.selection.value).toBe('primary_ballot');
    expect(block.selection.citation).toBe('Tex. Elec. Code § 171.022(a)(2)');
    expect(block.selection.source_url).toBe(CH171);
    expect(block.unit).toBe('precinct');
    expect(block.term_years?.value).toBe(2);
    expect(block.parties).toEqual(['democratic', 'republican']);
    expect(
      block.offices.map((o) => [o.key, o.office_type, o.schedule, o.track_set, o.partisan?.value]),
    ).toEqual([
      ['precinct-chair', 'party-precinct-committee', 'tx_party_primary', 'tx_party_office', true],
      ['county-chair', 'party-committee', 'tx_party_primary', 'tx_party_office', true],
    ]);
    // Every id the fragment names carries the family's prefix and is the base module's.
    for (const office of block.offices) {
      expect(office.schedule.startsWith('tx_party_')).toBe(true);
      expect(office.track_set.startsWith('tx_party_')).toBe(true);
      expect(txBaseRules.schedules).toContain(office.schedule);
      expect(txBaseRules.trackSets).toContain(office.track_set);
    }
  });

  it('party chairs per county and party', () => {
    const party = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(party).toEqual([
      [HAYS_DEMOCRATIC, 'Hays County Democratic Party'],
      [HAYS_REPUBLICAN, 'Hays County Republican Party'],
      [TRAVIS_DEMOCRATIC, 'Travis County Democratic Party'],
      [TRAVIS_REPUBLICAN, 'Travis County Republican Party'],
      ['party:TX:state:democratic', 'Texas Democratic Party'],
      ['party:TX:state:republican', 'Texas Republican Party'],
    ]);
    for (const [key, name] of party.filter(([k]) => !(k ?? '').includes(':state:'))) {
      // One county chair and one precinct chair office per county party: the precinct chair stands
      // for the county's precinct chairs until precinct data exists.
      expect(partyOffices(key ?? '').sort(), key).toEqual([
        [`${name ?? ''} County Chair`, 'party-committee', 1, 'primary_ballot'],
        [`${name ?? ''} Precinct Chair`, 'party-precinct-committee', 1, 'primary_ballot'],
      ]);
      for (const office of officesOf(run, key ?? '')) {
        expect(office.placeholder).toBe(false);
        const powers = run.expand.officePowers.filter((p) => p.office_key === office.slug);
        expect(powers.map((p) => [p.power_id, p.source_url]).sort()).toEqual(
          office.office_type_id === 'party-committee'
            ? [
                ['party-nominations', CH171],
                [
                  'poll-worker-appointments',
                  'https://tcss.legis.texas.gov/resources/EL/htm/EL.32.htm',
                ],
              ]
            : [['party-nominations', CH171]],
        );
        expect(office.field_meta['party_selection']?.source_url).toBe(CH171);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === `county_approx:${TRAVIS_DEMOCRATIC}`,
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.jurisdiction_key).toBe(TRAVIS_DEMOCRATIC);
  });

  it('elections follow the schedules', () => {
    // § 41.007: the general primary on the first Tuesday in March of even years and the runoff
    // primary on the fourth Tuesday in May; § 171.022(b) puts both chairs to the runoff. Each county
    // party gets its own party's contests only.
    for (const key of [TRAVIS_DEMOCRATIC, TRAVIS_REPUBLICAN, HAYS_DEMOCRATIC, HAYS_REPUBLICAN]) {
      const party = key.split(':')[3] ?? '';
      for (const officeType of ['party-precinct-committee', 'party-committee']) {
        const office = officeOf(key, officeType);
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          `${key} ${officeType}`,
        ).toEqual([
          ['2026-03-03', 'primary', party],
          ['2026-05-26', 'primary_runoff', party],
          ['2028-03-07', 'primary', party],
          ['2028-05-23', 'primary_runoff', party],
        ]);
      }
    }
  });

  it('precinct chairs file from the published opening', () => {
    // The Secretary of State's 2028 dates: precinct chairs from Tuesday, September 14, 2027, every
    // other primary office from Saturday, November 13, 2027, all by Monday, December 13, 2027 at
    // 6:00 PM; no track for a runoff.
    const expected: Record<string, [string, string | null, string, string | null][]> = {
      'party-precinct-committee': [['party_primary', '2027-09-14', '2027-12-13', '18:00']],
      'party-committee': [['party_primary', '2027-11-13', '2027-12-13', '18:00']],
    };
    for (const [officeType, tracks] of Object.entries(expected)) {
      const office = officeOf(HAYS_REPUBLICAN, officeType);
      const elections = electionsOf(run, office.slug);
      const primary = elections.find((e) => e.election_date === '2028-03-07');
      expect(
        tracksOf(run, primary?.source_key ?? '').map((t) => [
          t.track,
          t.opens_on,
          t.closes_on,
          t.closes_time,
        ]),
      ).toEqual(tracks);
      const runoff = elections.find((e) => e.election_date === '2028-05-23');
      expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
    }
  });
});

describe('Texas statute pass, party', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the family's saved units (Travis and Hays). The pass found the chairs' eligibility already in
  // force and no term start a calendar rule can state, so no new saved unit was needed.
  const MERGED = join(repoRoot(), 'data', 'templates', 'tx');
  const CH161 = 'https://tcss.legis.texas.gov/resources/EL/htm/EL.161.htm';
  /** The order of an office's merged eligibility kinds (B-offices). */
  const KIND_ORDER = [
    'min_age',
    'residency',
    'registered_voter',
    'party_member',
    'outside_employment_ban',
    'resign_to_run',
    'other',
  ];
  type Row = [kind: string, value: string, quote: string, sourceUrl: string, citation: string];
  const RESIDENCY: Row = [
    'residency',
    'resides in the election precinct',
    '(a) To be eligible to be a candidate for or to serve as a precinct chair, a person must reside in the election precinct in addition to satisfying the other applicable eligibility requirements.',
    CH171,
    'Tex. Elec. Code § 171.023(a)',
  ];
  const QUALIFIED_VOTER: Row = [
    'registered_voter',
    'qualified voter of the county',
    '(2) if the office is a county or precinct chair of a political party, be a qualified voter of the county.',
    CH161,
    'Tex. Elec. Code § 161.005(a)(2)',
  ];
  const NO_ELECTIVE_OFFICE: Row = [
    'outside_employment_ban',
    'may not be a candidate for, or hold, an elective office of the federal, state or county government',
    '(1) except as provided by Subsection (c), not be a candidate for nomination or election to, or be the holder of, an elective office of the federal, state, or county government; and',
    CH161,
    'Tex. Elec. Code § 161.005(a)(1)',
  ];
  /** Per office type: the entry's eligibility rows and its job restrictions, as the pass leaves them. */
  const EXPECTED: Record<string, { eligibility: Row[]; jobRestrictions: Row[] }> = {
    'party-precinct-committee': {
      eligibility: [RESIDENCY, QUALIFIED_VOTER],
      jobRestrictions: [NO_ELECTIVE_OFFICE],
    },
    'party-committee': { eligibility: [QUALIFIED_VOTER], jobRestrictions: [NO_ELECTIVE_OFFICE] },
  };
  const rows = (items: StateTemplate['eligibility_common']): Row[] =>
    items.map((e) => [e.kind, e.value, e.quote, e.source_url, e.citation]);

  let merged: PilotRun;
  let committee: PartyCommittee;
  let common: StateTemplate['eligibility_common'];

  beforeAll(async () => {
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'tx'));
    committee = template.party_committee;
    common = template.eligibility_common;
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: txRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template keeps the fragment's two entries, field for field.
    expect(committee).toEqual(PartyCommitteeSchema.parse(fragment.party_committee));
    expect(committee.offices.map((o) => [o.key, o.office_type])).toEqual([
      ['precinct-chair', 'party-precinct-committee'],
      ['county-chair', 'party-committee'],
    ]);
    for (const entry of committee.offices) {
      // § 171.022(c): "Each committee member serves for a term of two years beginning the 20th day
      // after runoff primary election day", a day counted from the runoff, which no calendar rule
      // of a term start states (O-D).
      expect(entry.term_start, entry.key).toBeNull();
      expect(entry.term_years?.quote, entry.key).toBe(
        'Each committee member serves for a term of two years beginning the 20th day after runoff primary election day.',
      );
      const expected = EXPECTED[entry.office_type];
      expect(rows(entry.eligibility), entry.key).toEqual(expected?.eligibility);
      expect(rows(entry.job_restrictions), entry.key).toEqual(expected?.jobRestrictions);
    }

    // Each saved county party's two chair offices carry their entry's rows, with the entry's value,
    // quote and page, and the state's common rows of every kind the entry does not set (none today),
    // in kind order (PIPE-expand step 2).
    for (const key of [TRAVIS_DEMOCRATIC, TRAVIS_REPUBLICAN, HAYS_DEMOCRATIC, HAYS_REPUBLICAN]) {
      const offices = officesOf(merged, key);
      expect(offices.map((o) => o.office_type_id).sort(), key).toEqual([
        'party-committee',
        'party-precinct-committee',
      ]);
      for (const office of offices) {
        const expected = EXPECTED[office.office_type_id];
        const own = [...(expected?.eligibility ?? []), ...(expected?.jobRestrictions ?? [])];
        const ownKinds = new Set(own.map(([kind]) => kind));
        const all = [...own, ...rows(common).filter(([kind]) => !ownKinds.has(kind))]
          .map((row, index) => ({ row, index, rank: KIND_ORDER.indexOf(row[0]) }))
          .sort((a, b) => a.rank - b.rank || a.index - b.index)
          .map(({ row: [kind, value, quote, sourceUrl] }) => [kind, value, quote, sourceUrl]);
        expect(
          (office.eligibility ?? []).map((e) => [e.kind, e.value, e.quote, e.source_url]),
          `${key} ${office.office_type_id}`,
        ).toEqual(all);
      }
    }
  });
});
