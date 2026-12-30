// New Hampshire's party family (the county committees) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/nh/party.yaml, RSA 667:21 and 667:22 and the family's rules part, over the
// captured tiger:county districts of Coos County (33007) and Hillsborough County (33011).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nhRules } from '@citizenrun/rules/states/nh';
import {
  NH_PARTY_NO_FILING,
  NH_PARTY_NO_PUBLIC_ELECTION,
  nhPartyPart,
} from '@citizenrun/rules/states/nh/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nh', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nh');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nh', 'party');
const RSA_667 = 'https://gc.nh.gov/rsa/html/LXIII/667/667-mrg.htm';

/** The two parties of the fragment, in its order. */
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
/** Coos County and Hillsborough County, the two counties of the saved capture. */
const COUNTIES = [
  ['33007', 'Coos County'],
  ['33011', 'Hillsborough County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no New
 * Hampshire part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('nh_party_');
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
    state: 'NH',
    holidays: (year) => ({ state: 'NH', year, holidays: federalHolidays(year) }),
    parts: [nhPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'nh-party-'));
  const templatePath = join(scratch, 'nh.yaml');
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

describe('New Hampshire party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'NH' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'NH',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...nhPartyPart.schedules, ...nhPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('nh_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // RSA 667:22: the nominees and state delegates determine each county committee in state or
    // county convention, of the number they apportion to the county; RSA 667:21, I: the convention
    // effects the party's organization for two years.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('RSA 667:22');
    expect(committee.selection.quote).toContain(
      'shall determine the membership of a county committee for their party either in said state convention or in county convention',
    );
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('RSA 667:22');
    expect(committee.seats_rule.quote).toContain('shall determine to apportion to each county');
    expect([committee.term_years?.value, committee.term_years?.citation]).toEqual([
      2,
      'RSA 667:21, I',
    ]);
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(committee.offices.map((o) => [o.key, o.office_type, o.placeholder])).toEqual([
      ['county-committee-member', 'party-committee', true],
    ]);
    const [entry] = committee.offices;
    expect(entry?.seats.count).toBeNull();
    expect(entry?.term_start).toBeNull();
    expect([entry?.term_years?.value, entry?.term_years?.citation]).toEqual([2, 'RSA 667:21, I']);
    expect(entry?.schedule).toBe(NH_PARTY_NO_PUBLIC_ELECTION);
    expect(entry?.track_set).toBe(NH_PARTY_NO_FILING);
    expect(entry?.partisan?.value).toBe(true);
    expect(entry?.eligibility).toEqual([]);
    for (const node of [
      committee.selection,
      committee.seats_rule,
      committee.term_years,
      entry?.term_years,
      entry?.partisan,
    ]) {
      expect(node?.source_url).toBe(RSA_667);
    }
    // The delegates to the state convention, elected by state representative district, and the
    // town and ward committees the code leaves to the party members are not written.
    expect(fragmentText).not.toMatch(/key: '?(state-convention-delegate|town-committee)/);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // The output is in key order: one jurisdiction per county of the capture plus state party units.
    const expected = [
      ...COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:NH:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
      ...PARTIES.map(([key, label]) => [`party:NH:state:${key}`, `New Hampshire ${label} Party`]),
    ].sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
    expect(parties).toEqual(expected);
    for (const [key, name] of parties.filter(([k]) => !(k ?? '').includes(':state:'))) {
      const offices = officesOf(run, key ?? '').map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
        o.placeholder,
      ]);
      // One county committee office per county party, one seat and flagged as a placeholder: the
      // size is the convention's (RSA 667:22), so no count is written; the term two years.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} County Committee Member`,
          'party-committee',
          1,
          2,
          'party_meeting',
          `county_approx:${key ?? ''}`,
          true,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:NH:33011:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    expect(district?.jurisdiction_key).toBe('party:NH:33011:republican');
  });

  it('party committees per county and party', () => {
    // The brief's case: one party jurisdiction per party in each county, each office carrying
    // `party_selection` cited, and no election because the selection is not `primary_ballot`.
    for (const [geoid] of COUNTIES) {
      for (const [key] of PARTIES) {
        const offices = officesOf(run, `party:NH:${geoid}:${key}`);
        expect(offices).toHaveLength(1);
        for (const office of offices) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe('RSA 667:22');
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('New Hampshire statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Coos and Hillsborough Counties. Every expected value is written by
  // hand from RSA 667:21 and 667:22 and RSA 653:6 on the General Court's site.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  /** The expansion's order of eligibility kinds (PIPE-expand step 2). */
  const KIND_ORDER = [
    'min_age',
    'residency',
    'registered_voter',
    'party_member',
    'outside_employment_ban',
    'resign_to_run',
    'other',
  ];

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'NH',
      officeTypeIds,
      powerIds,
      rules: nhRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: nhRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual(['county-committee-member']);

    // Written explicitly: Title LXIII fixes no day on which a county committee member's term begins
    // (the committee is chosen at a state convention the state chairman calls within a window, or
    // in county convention on his call, RSA 667:21, I and 667:22), and states no qualification for
    // a member: RSA 653:6's registered-voter rule is the convention delegate's, not the committee
    // member's. So the entry adds no term start, no eligibility row and no job restriction.
    const [written] = committee.offices;
    expect(written && 'term_start' in written).toBe(true);
    expect(written?.term_start).toBeNull();
    const [entry] = merged.party_committee.offices;
    expect(entry?.term_start).toBeNull();
    expect([entry?.term_years?.value, entry?.term_years?.citation]).toEqual([2, 'RSA 667:21, I']);
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toBeNull();
    expect(entry?.eligibility).toEqual([]);
    expect(entry?.job_restrictions).toEqual([]);

    // With no row of its own, each party office of the two counties carries the state's common rows
    // (the statewide family's `eligibility_common`) in kind order; the harness grounds nothing, so
    // each is low.
    const common = merged.eligibility_common
      .map((row, index) => ({ row, index, rank: KIND_ORDER.indexOf(row.kind) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ row }) => ({
        kind: row.kind,
        value: row.value,
        quote: row.quote,
        source_url: row.source_url,
        confidence: 'low',
      }));
    const partyKeys = mergedRun.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key);
    expect(partyKeys).toHaveLength((COUNTIES.length + 1) * PARTIES.length);
    for (const [geoid, county] of COUNTIES) {
      for (const [party, label] of PARTIES) {
        const key = `party:NH:${geoid}:${party}`;
        const offices = officesOf(mergedRun, key);
        expect(
          offices.map((o) => [o.title, o.office_type_id, o.term_years, o.party_selection]),
          key,
        ).toEqual([
          [
            `${county} ${label} Party County Committee Member`,
            'party-committee',
            2,
            'party_meeting',
          ],
        ]);
        for (const office of offices) {
          expect(office.eligibility ?? [], office.title).toEqual(common);
          expect(electionsOf(mergedRun, office.slug)).toEqual([]);
        }
      }
    }
  });
});
