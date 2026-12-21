// Texas's party family (county and precinct chairs) checked as its own fragment. Every expected
// value below is written by hand from data/templates/tx/party.yaml, the Election Code sections it
// cites and the Secretary of State's 2026 and 2028 primary calendars that the rules fixtures
// reproduce (packages/rules/src/__fixtures__/tx/party/).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txBaseRules } from '@citizenrun/rules/states/tx/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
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
    ]);
    for (const [key, name] of party) {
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
