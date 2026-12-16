// Vermont's party family (the town and county committees) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/vt/party.yaml, 17 V.S.A. §§ 2304, 2305, 2308 and 2317 and the family's rules part,
// over the captured tiger:county districts of Chittenden County (50007) and Essex County (50009).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  VT_PARTY_NO_FILING,
  VT_PARTY_NO_PUBLIC_ELECTION,
  vtPartyPart,
} from '@citizenrun/rules/states/vt/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'party');
const CHAPTER_45 = 'https://legislature.vermont.gov/statutes/fullchapter/17/045';

/** The three major parties the Secretary of State's parties page lists, in the fragment's order. */
const PARTIES = [
  ['democratic', 'Democratic'],
  ['progressive', 'Progressive'],
  ['republican', 'Republican'],
] as const;
/** Chittenden County and Essex County, the two counties of the saved capture. */
const COUNTIES = [
  ['50007', 'Chittenden County'],
  ['50009', 'Essex County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Vermont
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('vt_party_');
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
    state: 'VT',
    holidays: (year) => ({ state: 'VT', year, holidays: federalHolidays(year) }),
    parts: [vtPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'vt-party-'));
  const templatePath = join(scratch, 'vt.yaml');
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

describe('Vermont party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'VT' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'VT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...vtPartyPart.schedules, ...vtPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('vt_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // § 2304(a)(1): the town caucus elects the town committee, of the size the caucus deems
    // necessary, for two years; the schema has no town unit, so `district` stands for it.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('17 V.S.A. § 2304(a)(1)');
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('17 V.S.A. § 2304(a)(1)');
    expect(committee.seats_rule.quote).toContain(
      'consisting of such number of voters of the town as the caucus deems necessary',
    );
    expect(committee.term_years?.value).toBe(2);
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(committee.offices.map((o) => [o.key, o.office_type, o.placeholder])).toEqual([
      ['town-committee-member', 'party-precinct-committee', true],
      ['county-committee-member', 'party-committee', true],
    ]);
    expect(committee.offices.map((o) => [o.term_years?.value, o.term_years?.citation])).toEqual([
      [2, '17 V.S.A. § 2304(a)(1)'],
      [2, '17 V.S.A. § 2308(c)'],
    ]);
    for (const entry of committee.offices) {
      expect(entry.seats.count).toBeNull();
      expect(entry.term_start).toBeNull();
      expect(entry.schedule).toBe(VT_PARTY_NO_PUBLIC_ELECTION);
      expect(entry.track_set).toBe(VT_PARTY_NO_FILING);
      expect(entry.partisan?.value).toBe(true);
      for (const row of entry.eligibility) {
        expect(row.source_url).toBe(CHAPTER_45);
      }
    }
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', '17 V.S.A. § 2305(b)'],
      ['other', '17 V.S.A. § 2317'],
    ]);
    expect(committee.offices[1]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', '17 V.S.A. § 2308(b)'],
      ['other', '17 V.S.A. § 2305(a)(2)'],
      ['other', '17 V.S.A. § 2317'],
    ]);
    // Vermont's open primary: the code states no party-membership rule for either seat.
    for (const entry of committee.offices) {
      expect(entry.eligibility.map((e) => e.kind)).not.toContain('party_member');
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // The output is in key order: one jurisdiction per county of the capture and party.
    const expected = COUNTIES.flatMap(([geoid, county]) =>
      PARTIES.map(([key, label]) => [`party:VT:${geoid}:${key}`, `${county} ${label} Party`]),
    ).sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
    expect(parties).toEqual(expected);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
          o.placeholder,
        ])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      // A town and a county committee office per county party, each one seat and flagged as a
      // placeholder: the sizes are the caucus's and the State committee's (§§ 2304(a)(1),
      // 2308(a)), so no count is written; both terms two years.
      expect(offices, key).toEqual([
        [
          `${name ?? ''} County Committee Member`,
          'party-committee',
          1,
          2,
          'caucus',
          `county_approx:${key ?? ''}`,
          true,
        ],
        [
          `${name ?? ''} Town Committee Member`,
          'party-precinct-committee',
          1,
          2,
          'caucus',
          `county_approx:${key ?? ''}`,
          true,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:VT:50007:progressive',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    expect(district?.jurisdiction_key).toBe('party:VT:50007:progressive');
  });

  it('party committees per county and party', () => {
    // The brief's case: one party jurisdiction per party in each county, each office carrying
    // `party_selection` cited, and no election because the selection is not `primary_ballot`.
    for (const [geoid] of COUNTIES) {
      for (const [key] of PARTIES) {
        const offices = officesOf(run, `party:VT:${geoid}:${key}`);
        expect(offices).toHaveLength(2);
        for (const office of offices) {
          expect(office.party_selection).toBe('caucus');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            '17 V.S.A. § 2304(a)(1)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});
