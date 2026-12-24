// The District of Columbia's template, the folder data/templates/dc/ merged from its family
// fragments, expanded in process with the registered module composed from its family parts
// (PIPE-state-unit; D-950; 08 section 5.6 rule 11): over each family's own saved units. Every
// expected value below is written by hand from the fragments, the captures' rows, the cited
// sections and the District's rules module, never computed by the code under test.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { dcRules } from '@citizenrun/rules/states/dc';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'dc');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'dc');
/** The families with saved units; the counties and courts families write no unit kind. */
const FAMILIES = ['statewide', 'municipal', 'schools', 'special-districts', 'party'] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:DC';
const STATE_DISTRICT = 'tiger:state:11';
const CITY = 'census:124214';
const PUBLIC_SCHOOLS = 'census:101868';
const UNIVERSITY = 'census:183699';
const WMATA = 'census:144431';
const DEMOCRATIC = 'party:DC:11001:democratic';
const REPUBLICAN = 'party:DC:11001:republican';

/** The District's single-member district total, from the Office of ANCs' published list. */
const SMD_TOTAL = 345;

/**
 * The schedules the statewide part exports for entries held out of the template: the shadow
 * delegation (no Wikidata position item, 08 section 5.6 rule 4).
 */
const HELD_SCHEDULES = ['dc_shadow', 'dc_shadow_representative'];

const runs = new Map<Family, PilotRun>();
const units = new Map<Family, PilotUnits>();
let template: StateTemplate;

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

const dates = (run: PilotRun, slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

beforeAll(async () => {
  const text = await readTemplateFile(TEMPLATE);
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(text, {
    state: 'DC',
    officeTypeIds,
    powerIds,
    rules: dcRules,
    isFixture: false,
  });
  if (!result.ok) {
    throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
  }
  template = result.template;
  for (const name of FAMILIES) {
    const saved = await loadPilotUnits(join(FIXTURE, name));
    units.set(name, saved);
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: dcRules,
        units: saved,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 180_000);

describe('District of Columbia, the merged template', () => {
  it('the template validates', () => {
    expect([template.state, template.name, template.rules_module]).toEqual([
      'DC',
      'District of Columbia',
      'dc',
    ]);
    // One chamber, the Council's ward members on the SLDU wards 1 to 8 (no SLDL layer).
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.title,
        c.district_groups.flatMap((g) => (Array.isArray(g.districts) ? g.districts : [])),
      ]),
    ).toEqual([
      ['state-senate', 'Council member, Ward {label}', ['1', '3', '5', '6', '2', '4', '7', '8']],
    ]);
    expect(template.statewide.map((e) => [e.key, e.office_type])).toEqual([
      ['council-chair', 'state-senate'],
      ['council-at-large', 'state-senate'],
      ['dc-mayor', 'mayor'],
      ['attorney-general', 'attorney-general'],
      ['retirement-board-elected-trustees', 'pension-board'],
      ['state-board-of-education-at-large', 'state-education-board'],
    ]);
    // The city type: 49 commission entries and 8 ward State Board of Education entries, within
    // its 120; the public schools and the University are not elected.
    expect(
      template.government_types.map((t) => [t.key, t.kind, t.elected.value, t.offices.length]),
    ).toEqual([
      ['municipality', 'city', true, 57],
      ['school-district', 'school_district', false, 0],
      ['university', 'school_district', false, 0],
    ]);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['transit-authority', false],
    ]);
    expect([template.county_pay, template.party_committee.selection.value]).toEqual([
      'local',
      'primary_ballot',
    ]);
    // Every id the template names is the module's; every id the module exports is named, but the
    // two schedules of the held entries.
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...dcRules.schedules, ...dcRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    expect([...exported].filter((id) => !named.has(id)).sort()).toEqual(HELD_SCHEDULES);
    expect(rulesFor('DC')).toBe(dcRules);
  });

  it('the merged template expands each family unit: statewide entries in state:DC', () => {
    const run = family('statewide');
    expect(
      officesOf(run, STATE).map((o) => [o.title, o.office_type_id, o.seats, o.district_key]),
    ).toEqual(
      [
        ['At-large Member of the Council of the District of Columbia', 'state-senate', 4],
        ['Attorney General for the District of Columbia', 'attorney-general', 1],
        ['Chairman of the Council of the District of Columbia', 'state-senate', 1],
        [
          'District of Columbia Retirement Board, trustees elected by the police, fire and teachers plans',
          'pension-board',
          6,
        ],
        ['State Board of Education, At-large Member', 'state-education-board', 1],
        ['Mayor of the District of Columbia', 'mayor', 1],
      ].map((row) => [...row, STATE_DISTRICT]),
    );
    // Stage 2's refs: the Delegate and the eight wards.
    expect(units.get('statewide')?.knownRefs.map((r) => r.office_type_id)).toEqual([
      'us-house',
      ...Array.from({ length: 8 }, () => 'state-senate'),
    ]);
  });

  it('ANC offices carry the official ids and ward board seats fall back to the District', () => {
    const run = family('municipal');
    const offices = officesOf(run, CITY);
    const anc = offices.filter((o) => o.office_type_id === 'city-council');
    expect(anc).toHaveLength(SMD_TOTAL);
    for (const o of anc) {
      expect(o.title, o.title).toMatch(
        /^Advisory Neighborhood Commissioner, Single Member District (\d[A-G]|6\/8F)\d\d$/,
      );
    }
    expect(
      offices
        .filter((o) => o.office_type_id === 'state-education-board')
        .map((o) => [o.title, o.district_key]),
    ).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((ward) => [
        `State Board of Education, Ward ${String(ward)}`,
        `parent_fallback:${CITY}:ward-${String(ward)}`,
      ]),
    );
    expect(offices.every((o) => !o.placeholder)).toBe(true);
  });

  it('the school system gets no office', () => {
    const run = family('schools');
    expect(officesOf(run, PUBLIC_SCHOOLS)).toEqual([]);
    expect(officesOf(run, UNIVERSITY)).toEqual([]);
    // The city unit of this capture carries the same 353 offices as the municipal capture's.
    expect(officesOf(run, CITY)).toHaveLength(SMD_TOTAL + 8);
  });

  it('the appointed transit board gets no office', () => {
    expect(officesOf(family('special-districts'), WMATA)).toEqual([]);
  });

  it("party committees per party on the District's county", () => {
    const run = family('party');
    expect(
      run.expand.jurisdictions.filter((j) => j.kind === 'party').map((j) => [j.source_key, j.name]),
    ).toEqual([
      [DEMOCRATIC, 'District of Columbia Democratic Party'],
      [REPUBLICAN, 'District of Columbia Republican Party'],
    ]);
    for (const key of [DEMOCRATIC, REPUBLICAN]) {
      expect(
        officesOf(run, key).map((o) => [o.office_type_id, o.seats, o.party_selection]),
        key,
      ).toEqual([['party-committee', 1, 'primary_ballot']]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 January 2026 to 1,095 days after it.
    const statewide = family('statewide');
    const chair = officesOf(statewide, STATE).find((o) => o.title.startsWith('Chairman'));
    expect(dates(statewide, chair?.slug ?? '')).toEqual([
      '2026-06-16 primary d_c_statehood_green',
      '2026-06-16 primary democratic',
      '2026-06-16 primary republican',
      '2026-11-03 general',
    ]);
    const atLargeBoard = officesOf(statewide, STATE).find((o) =>
      o.title.startsWith('State Board of Education'),
    );
    expect(dates(statewide, atLargeBoard?.slug ?? '')).toEqual(['2028-11-07 general']);
    const municipal = family('municipal');
    const ward1 = officesOf(municipal, CITY).find((o) => o.title.endsWith('Ward 1'));
    expect(dates(municipal, ward1?.slug ?? '')).toEqual(['2026-11-03 general']);
    const smd = officesOf(municipal, CITY).find((o) => o.title.endsWith(' 1A10'));
    expect(dates(municipal, smd?.slug ?? '')).toEqual(['2026-11-03 general', '2028-11-07 general']);
    const [general] = electionsOf(municipal, smd?.slug ?? '');
    expect(
      tracksOf(municipal, general?.source_key ?? '').map((t) => [t.track, t.closes_on]),
    ).toEqual([['nonpartisan', '2026-08-05']]);
    const party = family('party');
    const [democratic] = officesOf(party, DEMOCRATIC);
    expect(dates(party, democratic?.slug ?? '')).toEqual(['2026-06-16 primary democratic']);
  });

  it('every family run leaves no active unit of an elected type without an office', () => {
    // The District's whole stage 1 output: the state unit, the city, the public schools, the
    // University and the transit authority. The city holds 345 + 8 offices, the state unit 6 and
    // the two party jurisdictions 1 each; the school units and the transit authority are of types
    // and a block that are not elected, so they get no office and no placeholder. The only
    // placeholders are the party committees, whose seats each party's plan sets.
    const placeholders = FAMILIES.flatMap((name) =>
      family(name).expand.offices.filter((o) => o.placeholder),
    );
    expect([
      ...new Set(placeholders.map((o) => `${o.jurisdiction_key} ${o.office_type_id}`)),
    ]).toEqual([
      'party:DC:11001:democratic party-committee',
      'party:DC:11001:republican party-committee',
    ]);
    expect(officesOf(family('statewide'), STATE)).toHaveLength(6);
    expect(officesOf(family('municipal'), CITY)).toHaveLength(SMD_TOTAL + 8);
    for (const name of FAMILIES) {
      for (const check of family(name).expand.checks) {
        expect(check.passed, `${name} ${check.name} ${check.detail}`).toBe(true);
      }
    }
  });

  it('every family run passes the deadlines check', () => {
    // Stage 5 drops a track that closes after its election and fails the blocking check (08
    // PIPE-plausibility). The write-in declaration of § 1-1001.08(r) is due after the election, so
    // the module gives no write-in track and no track is dropped.
    for (const name of FAMILIES) {
      const { deadlines } = family(name);
      const plausible = deadlines.checks.find((c) => c.name === 'rules_plausible');
      expect(plausible, name).toEqual({
        name: 'rules_plausible',
        passed: true,
        detail: 'rule_implausible=0',
      });
      expect(
        deadlines.tracks.filter((t) => t.track === 'write_in').map((t) => t.source_key),
        name,
      ).toEqual([]);
    }
  });
});

describe('District of Columbia statute pass, merged', () => {
  const CODE = 'https://code.dccouncil.gov/us/dc/council/code/sections/';

  /** The office's power rows as [power, relevance, source_url], by power id. */
  function powerRows(name: Family, jurisdictionKey: string, title: string) {
    const run = family(name);
    const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  }

  it('statewide: the Attorney General prosecutes local offences and the trustees control the Funds', () => {
    // D.C. Code § 32-1306(a)(2)(A) and § 23-101(a), each shared with another body (2).
    expect(powerRows('statewide', STATE, 'Attorney General for the District of Columbia')).toEqual([
      ['charging-decisions', 2, `${CODE}23-101`],
      ['labor-law-enforcement', 2, `${CODE}32-1306`],
    ]);
    // § 1-711(a): the Board's "exclusive authority and discretion" over the Funds (3).
    expect(
      powerRows(
        'statewide',
        STATE,
        'District of Columbia Retirement Board, trustees elected by the police, fire and teachers plans',
      ),
    ).toEqual([['pension-investment', 3, `${CODE}1-711`]]);
  });

  it('municipal: a commissioner advises with relevance 1, serves unpaid and starts on 2 January', () => {
    const run = family('municipal');
    const title = 'Advisory Neighborhood Commissioner, Single Member District 1A10';
    // § 1-309.10(a): advice on planning, streets and health only; the twelve defaults are gone.
    expect(powerRows('municipal', CITY, title)).toEqual([
      ['local-transport-funding', 1, `${CODE}1-309.10`],
      ['public-health-programs', 1, `${CODE}1-309.10`],
      ['zoning-land-use', 1, `${CODE}1-309.10`],
    ]);
    // § 1-309.13(o): no compensation for personal services, and no maximum.
    const [office] = officesOf(run, CITY).filter((o) => o.title === title);
    expect([
      office?.pay_kind,
      office?.pay_amount_cents,
      office?.pay_period,
      office?.pay_max_cents,
      office?.pay_max_period,
    ]).toEqual(['none', 0, 'year', null, null]);
    // § 1-309.06(b)(1): a commissioner elected on 3 November 2026 serves from 2 January 2027.
    const entry = template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'anc-1a10');
    expect(entry?.term_start?.citation).toBe('D.C. Code § 1-309.06(b)(1)');
    expect(entry?.term_start && termStartDate(entry.term_start.value, 2026)).toBe('2027-01-02');
  });

  it("schools: the Ward 4 member approves the State Superintendent's standards and draws the statutory salary", () => {
    // § 38-2652(a)(2), shared with the State Superintendent (2); § 1-611.10(a) sets the 2024
    // statutory base salary of $20,000/yr (adjusted annually by CPI-U), with no maximum.
    const title = 'State Board of Education, Ward 4';
    expect(powerRows('schools', CITY, title)).toEqual([
      ['state-education-policy', 2, `${CODE}38-2652`],
    ]);
    const [office] = officesOf(family('schools'), CITY).filter((o) => o.title === title);
    expect([office?.pay_kind, office?.pay_amount_cents, office?.pay_max_cents]).toEqual([
      'salary',
      2_000_000,
      null,
    ]);
  });

  it('courts: no judge, county set or retention contest reaches the merged run', () => {
    // §§ 1-204.31 and 1-204.33: the President appoints every judge; a further term follows the
    // Tenure Commission, not a vote.
    expect(template.county_sets).toEqual([]);
    const courtTypes = new Set(['state-appellate-judge', 'trial-judge', 'justice-of-the-peace']);
    for (const name of FAMILIES) {
      const run = family(name);
      expect(
        run.expand.offices.filter((o) => courtTypes.has(o.office_type_id)),
        name,
      ).toEqual([]);
      expect(
        run.expand.elections.filter((e) => e.kind === 'retention'),
        name,
      ).toEqual([]);
    }
  });

  it("party: a committee member must have lived in the District for the election's 90 days", () => {
    // § 1-1001.08(b)(1)(A), after the wave's rows on both committees.
    const run = family('party');
    for (const key of [DEMOCRATIC, REPUBLICAN]) {
      const [member] = officesOf(run, key);
      expect(
        member?.eligibility
          ?.filter((e) => e.source_url === `${CODE}1-1001.08` && e.kind === 'residency')
          .map((e) => [e.value, e.quote]),
        key,
      ).toEqual([
        [
          'a bona fide resident of the District continuously since the start of the 90 days ending on the election date',
          'No person shall hold elected office pursuant to this section unless the person has been a bona fide resident of the District of Columbia continuously since the beginning of the 90-day period ending on the date of the next election, and is a qualified elector registered under § 1-1001.07.',
        ],
      ]);
    }
  });
});
