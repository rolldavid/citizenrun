// California's party family (D-950, D-951): its fragment checked alone, the block it took from the
// single file, and its county central committees expanded over the captured county rows of Colusa
// (06011) and Los Angeles (06037) with the state's module. The fragment names only ids the module
// exports, so the family has no rules part. Every expected value is written by hand from
// data/templates/ca/party.yaml, Elections Code sections 1000, 7225 and 8020, and the Secretary of
// State's published 2024 primary calendar.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

// Between the 158th and the 88th day before the 5 March 2024 presidential primary, so the window
// holds that primary and its published filing dates.
const TODAY = '2023-12-01';
const NOW = new Date('2023-12-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'party.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'party');

const PARTIES = [
  ['american_independent', 'American Independent'],
  ['democratic', 'Democratic'],
  ['green', 'Green'],
  ['libertarian', 'Libertarian'],
  ['peace_and_freedom', 'Peace And Freedom'],
  ['republican', 'Republican'],
] as const;
const COUNTIES = [
  ['06011', 'Colusa County'],
  ['06037', 'Los Angeles County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature
 * and the federal block), which the California module does not export: a stand-in part gives them
 * no contest and no track, so the merged fragment validates and expands with the real module.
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
      caRules.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      caRules.trackSets,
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
    state: 'CA',
    holidays: (year) => caRules.holidays(year),
    base: caBaseRules,
    parts: [stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ca-party-'));
  const templatePath = join(scratch, 'ca.yaml');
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

describe('California party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'CA' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the module.
    const validated = validateTemplateText(fragment.text, {
      state: 'CA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // The fragment names only the module's own ids, so no part is needed.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['county-central-committee', 'ca_presidential_primary_committee', 'ca_party_committee'],
    ]);
    for (const office of committee.offices) {
      expect(caRules.schedules).toContain(office.schedule);
      expect(caRules.trackSets).toContain(office.track_set);
    }
    // The fragment carries the party block alone; every other key is the fixture's.
    expect(fragment.stubbed).not.toContain('party_committee');
  });

  it('the moved entries are unchanged', async () => {
    const single = asWritten(
      StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'ca.yaml'))
        .party_committee,
    );
    const fragmentBlock = parseYaml(await readFile(FRAGMENT, 'utf8'), 'party.yaml') as {
      party_committee: unknown;
    };
    expect(fragmentBlock.party_committee).toEqual(single);
    expect(asWritten(fragment.template.party_committee)).toEqual(single);
  });

  it('each saved unit expands to its offices', () => {
    // One party jurisdiction per county and party (PIPE-expand step 6), named "<county> <party> Party".
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([party, label]) => [`party:CA:${geoid}:${party}`, `${county} ${label} Party`]),
      ),
    );
    // Each holds the committee member's office. The count is computed per supervisor or Assembly
    // district from the last gubernatorial vote (Elections Code §§ 7200 to 7203), so the entry
    // states none: the entry's office is a placeholder of one seat with no proof of a seat count
    // (PIPE-expand step 2, as the party block gives it).
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const key = `party:CA:${geoid}:${party}`;
        const offices = officesOf(run, key);
        expect(
          offices.map((o) => [
            o.title,
            o.office_type_id,
            o.term_years,
            o.body_size,
            o.partisan,
            o.party_selection,
            o.district_key,
            o.placeholder,
            o.seats,
          ]),
          key,
        ).toEqual([
          [
            `${county} ${label} Party County Central Committee Member`,
            'party-committee',
            null,
            null,
            true,
            'primary_ballot',
            `county_approx:${key}`,
            true,
            1,
          ],
        ]);
        expect(Object.keys(only(offices).field_meta), key).not.toContain('seats');
      }
    }
    // The family's offices only: no party office takes another family's key.
    const partyRefs = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyRefs.map((r) => r.template_key))]).toEqual([
      'county-central-committee',
    ]);
    expect(partyRefs).toHaveLength(COUNTIES.length * PARTIES.length);
  });

  it('county central committees are elected at the presidential primary, one ballot per party', () => {
    // Window from 2022-10-27: 5 March 2024, the first Tuesday after the first Monday in March of a
    // presidential year (§ 1000), at which a committee may be elected in each county (§ 7225).
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const office = only(officesOf(run, `party:CA:${geoid}:${party}`));
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          `${geoid} ${party}`,
        ).toEqual([['2024-03-05', 'primary', party]]);
      }
    }
  });

  it('committee candidates file on the published 2024 dates', () => {
    // The 2024 primary calendar: "9/29/23 8. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — to
    // MEMBER OF COUNTY CENTRAL COMMITTEE 12/8/23 … (E-158 to E-88)", and item 60, "No later than
    // 5:00 p.m." on 8 December 2023, with the county elections official.
    const office = only(officesOf(run, 'party:CA:06037:green'));
    const election = only(electionsOf(run, office.slug));
    expect(
      tracksOf(run, election.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([
      ['party_primary', '2023-09-29', '2023-12-08', '17:00', 'the county elections official'],
    ]);
  });

  it('the member count stays unstated until a shape holds it', () => {
    // The held per-district counts: the entry is a placeholder with no seats, the apportionment
    // rule cited, and no term (no section states one in years).
    const committee = fragment.template.party_committee;
    const member = only(committee.offices);
    expect([member.placeholder, member.seats.count, member.seats.district_count]).toEqual([
      true,
      null,
      null,
    ]);
    expect([committee.unit, committee.seats_rule.citation, committee.term_years]).toEqual([
      'district',
      'Cal. Elections Code § 7200(a)',
      null,
    ]);
    expect([committee.selection.value, committee.selection.citation]).toEqual([
      'primary_ballot',
      'Cal. Elections Code § 7225',
    ]);
  });
});
