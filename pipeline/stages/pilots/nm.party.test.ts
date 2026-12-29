// New Mexico's party family (the county parties' convention delegates and central committee
// members) checked as its own fragment, before the state's folder has state.yaml. Every expected
// value below is written by hand from data/templates/nm/party.yaml, NMSA 1978, §§ 1-7-3, 1-8-8 and
// 1-8-21.1 and the family's rules part; the statute pass block at the end runs the merged folder.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nmRules } from '@citizenrun/rules/states/nm';
import { nmPartyPart } from '@citizenrun/rules/states/nm/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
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
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nm');
const FRAGMENT = join(TEMPLATE, 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'party');

/** The two major parties of D-318's fallback, as the fragment lists them. */
const PARTIES = ['democratic', 'republican'] as const;
const LABELS: Readonly<Record<(typeof PARTIES)[number], string>> = {
  democratic: 'Democratic',
  republican: 'Republican',
};
/** Bernalillo County and Harding County, the two counties of the saved capture. */
const COUNTIES = [
  ['35001', 'Bernalillo County'],
  ['35021', 'Harding County'],
] as const;
const PARTY_KEYS = ['convention-delegate', 'county-central-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no New
 * Mexico part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('nm_party_');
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
    state: 'NM',
    holidays: (year) => ({ state: 'NM', year, holidays: federalHolidays(year) }),
    parts: [nmPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'nm-party-'));
  const templatePath = join(scratch, 'nm.yaml');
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

describe('New Mexico party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'NM' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'NM',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...nmPartyPart.schedules, ...nmPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('nm_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // § 1-7-3(H): meetings to elect party officers, delegates included, are held at a public place
    // in the week the state party chair specifies; § 1-7-3(D): the party's filed rules give the
    // method of selecting its central committee members and officers.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('NMSA 1978, § 1-7-3(H)');
    expect(committee.unit).toBe('county');
    expect(committee.seats_rule.citation).toBe('NMSA 1978, § 1-7-3(D)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to,
        o.seats.count,
        o.term_years,
        o.placeholder,
        o.schedule,
        o.track_set,
        o.partisan?.citation,
        o.eligibility,
        o.wikidata_position,
      ]),
    ).toEqual([
      [
        'convention-delegate',
        'party-precinct-committee',
        null,
        null,
        null,
        true,
        'nm_party_meeting',
        'nm_party_no_filing',
        'NMSA 1978, § 1-8-21.1(B)',
        [],
        null,
      ],
      [
        'county-central-committee-member',
        'party-committee',
        null,
        null,
        null,
        true,
        'nm_party_meeting',
        'nm_party_no_filing',
        'NMSA 1978, § 1-8-8(C)',
        [],
        null,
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
        PARTIES.map((party) => [`party:NM:${geoid}:${party}`, `${county} ${LABELS[party]} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const party of PARTIES) {
        const key = `party:NM:${geoid}:${party}`;
        const name = `${county} ${LABELS[party]} Party`;
        const offices = officesOf(run, key)
          .map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.placeholder,
            o.district_key,
          ])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
        // The central committee members and the delegates, whose numbers each party's rules set,
        // each as one seat that keeps its entry's placeholder flag (PIPE-expand step 2).
        expect(offices, key).toEqual([
          [
            `${name} Central Committee Member`,
            'party-committee',
            1,
            null,
            null,
            true,
            `county_approx:${key}`,
          ],
          [
            `${name} Convention Delegate`,
            'party-precinct-committee',
            1,
            null,
            'party_meeting',
            true,
            `county_approx:${key}`,
          ],
        ]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:NM:35021:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
    expect(partyOffices).toHaveLength(COUNTIES.length * PARTIES.length * PARTY_KEYS.length);
  });

  it('party seats follow the code', () => {
    // The brief's case: selection is not primary_ballot, so the party offices carry
    // party_selection and have no election.
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const offices = officesOf(run, `party:NM:${geoid}:${party}`);
        expect(offices).toHaveLength(2);
        for (const office of offices) {
          // Only the delegates' meetings are in the code: it says nothing of the committee's members.
          const delegate = office.office_type_id === 'party-precinct-committee';
          expect(office.party_selection).toBe(delegate ? 'party_meeting' : null);
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            delegate ? 'NMSA 1978, § 1-7-3(H)' : undefined,
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('New Mexico statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Bernalillo County and Harding County. Chapter 1 fixes no term start and no
  // qualification for a convention delegate or a county central committee member: § 1-7-3(D) to (F)
  // leave the selection, the vacancies and the duties of party officers to each party's filed rules,
  // and § 1-7-3(H) puts their election at the party's own meetings. The pass adds no field.
  const COMMON = {
    kind: 'registered_voter',
    value: 'qualified elector of New Mexico',
    quote:
      'Every citizen of the United States who is a legal resident of the state and is a qualified elector therein, shall be qualified to hold any elective public office except as otherwise provided in this constitution.',
    source_url: 'https://nmonesource.com/nmos/c/en/5916/1/document.do',
  };

  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    mergedCommittee = (parseYaml(text, 'nm') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: nmRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(committee);
    // O-D: no section of Chapter 1 fixes when a party office's term begins, so none is written, in
    // the fragment or in the template output; the code sets no qualification and no restriction.
    expect(
      mergedCommittee.offices.map((o) => [
        o.key,
        o.term_start ?? null,
        o.eligibility,
        o.job_restrictions,
      ]),
    ).toEqual(PARTY_KEYS.map((key) => [key, null, [], []]));
    expect(
      merged.template.template.party_committee.offices.map((o) => [
        o.key,
        o.term_start,
        o.term_years,
      ]),
    ).toEqual(PARTY_KEYS.map((key) => [key, null, null]));
    // Every party office of the saved counties carries only the state's common row (N.M. Const. art.
    // VII, sec. 2(A), the statewide family's), which fills the kind the entry leaves empty; the
    // harness grounds nothing, so the row is low. No office has a term or an election.
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        const jurisdiction = `party:NM:${geoid}:${party}`;
        const offices = [...officesOf(merged, jurisdiction)].sort((a, b) =>
          a.office_type_id.localeCompare(b.office_type_id),
        );
        expect(
          offices.map((o) => [o.office_type_id, o.party_selection, o.term_years]),
          jurisdiction,
        ).toEqual([
          ['party-committee', null, null],
          ['party-precinct-committee', 'party_meeting', null],
        ]);
        for (const office of offices) {
          expect(office.eligibility, office.slug).toEqual([{ ...COMMON, confidence: 'low' }]);
          expect(electionsOf(merged, office.slug)).toEqual([]);
        }
      }
    }
  });
});
