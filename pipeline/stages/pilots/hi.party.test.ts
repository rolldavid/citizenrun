// Hawaii's party family (the county committee officers of each qualified party) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/hi/party.yaml, HRS §§ 11-61, 11-63 and 11-64 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { hiRules } from '@citizenrun/rules/states/hi';
import { hiPartyPart } from '@citizenrun/rules/states/hi/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { PartyCommitteeSchema } from '../../templates/schema.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'hi', 'party');

/** The qualified parties of the 2026 elections, as the fragment lists them. */
const PARTIES = ['democratic', 'green', 'libertarian', 'republican'] as const;
const LABELS: Readonly<Record<(typeof PARTIES)[number], string>> = {
  democratic: 'Democratic',
  green: 'Green',
  libertarian: 'Libertarian',
  republican: 'Republican',
};
/** The saved counties' GEOIDs and their stage 1 district names. */
const COUNTIES = [
  ['15003', 'Honolulu County'],
  ['15009', 'Maui County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Hawaii
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates and expands with the family's part.
 */
function stubPart(template: StateTemplate): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.statewide,
    ...template.government_types.flatMap((g) => g.offices),
    ...template.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('hi_party_');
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
    state: 'HI',
    holidays: (year) => ({ state: 'HI', year, holidays: federalHolidays(year) }),
    parts: [hiPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'hi-party-'));
  const templatePath = join(scratch, 'hi.yaml');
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

describe('Hawaii party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'HI' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...hiPartyPart.schedules, ...hiPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('hi_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // HRS § 11-61(a): every party keeps a central committee and county committees in each county
    // other than Kalawao; § 11-64: their officers are listed with the chief election officer and the
    // county clerks.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('HRS § 11-61(a)');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('HRS § 11-64');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern,
        o.seats.count,
        o.term_years,
        o.placeholder,
        o.schedule,
        o.track_set,
        o.partisan?.citation,
        o.eligibility,
      ]),
    ).toEqual([
      [
        'county-committee-officer',
        'party-committee',
        '^(?!Kalawao County ).+',
        null,
        null,
        true,
        'hi_party_meeting',
        'hi_party_no_filing',
        'HRS § 11-61(a)',
        [],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key (PIPE-expand step 6, D-673).
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map((party) => [`party:HI:${geoid}:${party}`, `${county} ${LABELS[party]} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const party of PARTIES) {
        const key = `party:HI:${geoid}:${party}`;
        const name = `${county} ${LABELS[party]} Party`;
        // The county committee's officers, whose number each party's rules set, as one seat.
        expect(
          officesOf(run, key).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.district_key,
          ]),
          key,
        ).toEqual([
          [
            `${name} Committee Officer`,
            'party-committee',
            1,
            null,
            'party_meeting',
            `county_approx:${key}`,
          ],
        ]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:HI:15003:democratic',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))]).toEqual([
      'county-committee-officer',
    ]);
    expect(partyOffices).toHaveLength(COUNTIES.length * PARTIES.length);
  });

  it('Kalawao County takes no county committee', () => {
    // § 11-61(a) gives Kalawao no county committee: the entry's pattern leaves out its party
    // jurisdictions. Stage 1 draws no county district for Kalawao (it has no county government and
    // no unit placed in it), so no saved unit can show it; the pattern is checked on the names
    // PIPE-expand step 6 would give.
    const pattern = new RegExp(committee.offices[0]?.applies_to?.name_pattern ?? '$^');
    for (const party of PARTIES) {
      expect(pattern.test(`Kalawao County ${LABELS[party]} Party`), party).toBe(false);
      for (const [, county] of COUNTIES) {
        expect(pattern.test(`${county} ${LABELS[party]} Party`), party).toBe(true);
      }
    }
    expect(run.expand.jurisdictions.filter((j) => j.name.startsWith('Kalawao'))).toEqual([]);
  });

  it('party committee officers get no election', () => {
    for (const party of PARTIES) {
      const offices = officesOf(run, `party:HI:15009:${party}`);
      expect(offices).toHaveLength(1);
      for (const office of offices) {
        expect(office.party_selection).toBe('party_meeting');
        expect(office.field_meta['party_selection']?.rule_citation).toBe('HRS § 11-61(a)');
        expect(electionsOf(run, office.slug)).toEqual([]);
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

// The statute pass (D-942): HRS chapter 11, part V (§§ 11-61 to 11-65) and chapter 12 fix neither
// when a party committee officer's term begins nor who may be one, so the pass wrote no term_start
// and no eligibility row; the merged template and its expansion carry the fragment's empty values.
describe('Hawaii statute pass, party', () => {
  let merged: PartyCommittee;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const text = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'hi'));
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(text, {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules: hiRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template.party_committee;
    mergedRun = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'hi'),
      rules: hiRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template's party block is the fragment's, with the schema's defaults.
    expect(merged).toEqual(PartyCommitteeSchema.parse(committee));
    expect(
      merged.offices.map((o) => [o.key, o.term_start, o.eligibility, o.job_restrictions]),
    ).toEqual([['county-committee-officer', null, [], []]]);
    // A saved county's party offices: one officer office per party, with no eligibility row.
    for (const party of PARTIES) {
      const key = `party:HI:15003:${party}`;
      expect(
        officesOf(mergedRun, key).map((o) => [o.title, o.office_type_id, o.eligibility]),
        key,
      ).toEqual([
        [`Honolulu County ${LABELS[party]} Party Committee Officer`, 'party-committee', null],
      ]);
    }
  });
});
