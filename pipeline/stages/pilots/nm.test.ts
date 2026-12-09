// New Mexico's template, the folder data/templates/nm/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the New Mexico rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { nmRules } from '@citizenrun/rules/states/nm';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nm');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts/units',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:NM';
const STATE_DISTRICT = 'tiger:state:35';
const BERNALILLO_COUNTY = 'census:208788';
const HARDING_COUNTY = 'census:139308';
const ALBUQUERQUE = 'census:170378';
const RIO_RANCHO = 'census:170404';
const CUBA = 'census:190925';
const ALBUQUERQUE_SCHOOLS = 'census:109441';
const WATER_SANITATION = 'census:152499'; // Ranchos De Placitas Water and Sanitation District
const ACEQUIA = 'census:152709'; // Canon Community Ditch
const LAND_GRANT = 'census:195093'; // Atrisco Land Grant
const SOLID_WASTE = 'census:223615'; // Lea County Solid Waste Authority

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Capture, { units: PilotUnits; run: PilotRun }>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found.run;
}

function byFirst(a: readonly unknown[], b: readonly unknown[]): number {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byFirst);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

/** Each election of the office with its tracks: kind, opening day and closing day. */
function tracksByElection(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
): [string, string, [string, string | null, string | null][]][] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    tracksOf(run, e.source_key).map((t): [string, string | null, string | null] => [
      t.track,
      t.opens_on,
      t.closes_on,
    ]),
  ]);
}

// The window runs from 400 days before 7 December 2026 to 1,095 days after it. The primary is the
// first Tuesday after the first Monday in June (1-8-11): 2 June 2026, 6 June 2028; the general the
// first Tuesday after the first Monday in November: 3 November 2026, 7 November 2028. The 2026
// proclamation names the Democratic and Republican parties' primaries.
function partisan(primary: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(name, {
      units,
      run: await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: nmRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    });
  }
}, 240_000);

describe('New Mexico, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NM',
      officeTypeIds,
      powerIds,
      rules: nmRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'NM',
      'New Mexico',
      'nm',
    ]);
    // N.M. Const. art. V, sec. 1's seven officers; the PERA board's member-elected seats
    // (10-11-130(B)); the Public Education Commission's ten districts (22-3B-2); the Supreme Court
    // and the Court of Appeals; the district courts of the judicial districts of several counties
    // (34-6-1), the 2nd and 3rd being one county each.
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-auditor',
      'state-treasurer',
      'commissioner-of-public-lands',
      'pera-board-state-coverage-plan-members',
      'pera-board-municipal-coverage-plan-members',
      'pera-board-retired-members',
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(
        (n) => `public-education-commission-district-${String(n)}`,
      ),
      'supreme-court',
      'court-of-appeals',
      ...[1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((n) => `district-court-${String(n)}`),
    ]);
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    for (const entry of template.statewide.filter((e) => e.district !== null)) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    // Art. IV, sec. 4: the Senate for four years from 2024, the House for two; pay is set by law
    // from the fifty-ninth legislature (art. IV, sec. 10), not a stated amount.
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.schedule,
        c.track_set,
        c.term_years?.value ?? null,
        c.pay,
        c.district_groups.map((g) => [g.group, g.every, g.first]),
      ]),
    ).toEqual([
      ['state-senate', 'nm_legislature', 'nm_partisan', 4, null, [['A', 4, 2024]]],
      ['state-house', 'nm_legislature', 'nm_partisan', 2, null, [['A', 2, 2026]]],
    ]);
    expect(template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['county', 'county'],
      ['municipality', 'city'],
      ['school-district', 'school_district'],
      ['community-college', 'school_district'],
    ]);
    expect(template.county_pay).toBe('local');
    expect([
      template.party_committee.selection.value,
      template.party_committee.unit,
      template.party_committee.parties,
    ]).toEqual(['party_meeting', 'county', ['democratic', 'republican']]);
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    // D-321's order: water first (no fire district block: fire protection is a county or
    // municipal department), then hospital and soil and water; acequias and land grants are
    // elected by parciantes and heirs, not by the district's voters (the fragment's quotes).
    const blocks = template.special_districts.map((b) => [b.key, b.elected.value]);
    expect(blocks.slice(0, 1)).toEqual([['water-and-sanitation-district', true]]);
    expect(blocks).toContainEqual(['special-hospital-district', true]);
    expect(blocks).toContainEqual(['soil-and-water-conservation-district', true]);
    expect(blocks).toContainEqual(['acequia-community-ditch', false]);
    expect(blocks).toContainEqual(['land-grant-merced', false]);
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
    const exported = new Set([...nmRules.schedules, ...nmRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('NM')).toBe(nmRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the governor on the state, in 2026.
    const statewide = capture('statewide');
    const governor = officeByTitle(statewide, STATE, 'Governor of New Mexico');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);
    expect(datesOf(statewide, STATE, 'Governor of New Mexico')).toEqual(
      partisan('2026-06-02', '2026-11-03'),
    );

    // Counties: Bernalillo's five commission districts (4-38-3(A)), its row officers, its district
    // attorney, and the courts family's county offices (the Second Judicial District's 31 judges,
    // 34-6-5; the Metropolitan Court's 19, 34-8A-8(C); the probate judge, art. X, sec. 2(B)).
    expect(rows(capture('counties'), BERNALILLO_COUNTY)).toEqual(
      (
        [
          ['Bernalillo County Assessor', 'county-assessor', 1, false, 'tiger:county:35001'],
          ...[1, 2, 3, 4, 5].map((n): Row => [
            'Bernalillo County Board of County Commissioners',
            'county-commission',
            1,
            false,
            `parent_fallback:census:208788:district-${String(n)}`,
          ]),
          ['Bernalillo County Clerk', 'county-clerk', 1, false, 'tiger:county:35001'],
          ['Bernalillo County Probate Judge', 'trial-judge', 1, false, 'tiger:county:35001'],
          ['Bernalillo County Sheriff', 'sheriff', 1, false, 'tiger:county:35001'],
          ['Bernalillo County Treasurer', 'county-treasurer', 1, false, 'tiger:county:35001'],
          [
            'District Attorney, 2nd Judicial District',
            'district-attorney',
            1,
            false,
            'tiger:county:35001',
          ],
          [
            'Judge of the Bernalillo County Metropolitan Court',
            'trial-judge',
            19,
            false,
            'tiger:county:35001',
          ],
          [
            'Judge of the Second Judicial District Court',
            'trial-judge',
            31,
            false,
            'tiger:county:35001',
          ],
        ] as Row[]
      ).sort(byFirst),
    );
    // Harding: the commission on its placeholder entry (three or five, 4-38-2(A)) and a magistrate.
    expect(rows(capture('counties'), HARDING_COUNTY)).toEqual(
      (
        [
          ['Harding County Assessor', 'county-assessor', 1, false, 'tiger:county:35021'],
          [
            'Harding County Board of County Commissioners',
            'county-commission',
            1,
            true,
            'tiger:county:35021',
          ],
          ['Harding County Clerk', 'county-clerk', 1, false, 'tiger:county:35021'],
          ['Harding County Magistrate Judge', 'trial-judge', 1, false, 'tiger:county:35021'],
          ['Harding County Probate Judge', 'trial-judge', 1, false, 'tiger:county:35021'],
          ['Harding County Sheriff', 'sheriff', 1, false, 'tiger:county:35021'],
          ['Harding County Treasurer', 'county-treasurer', 1, false, 'tiger:county:35021'],
        ] as Row[]
      ).sort(byFirst),
    );

    // Municipal: Albuquerque's nine council districts (its charter) and mayor; Cuba on the
    // governing body's placeholder entry with its municipal judge.
    const municipal = capture('municipal');
    expect(rows(municipal, ALBUQUERQUE)).toEqual(
      (
        [
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
            `Albuquerque city Council, District ${String(n)}`,
            'city-council',
            1,
            false,
            `parent_fallback:census:170378:district-${String(n)}`,
          ]),
          ['Albuquerque city Mayor', 'mayor', 1, false, 'tiger:place:3502000'],
        ] as Row[]
      ).sort(byFirst),
    );
    expect(rows(municipal, CUBA)).toEqual([
      ['Cuba village Governing Body', 'city-council', 1, true, 'tiger:place:3519150'],
      ['Cuba village Municipal Judge', 'trial-judge', 1, false, 'tiger:place:3519150'],
    ]);

    // Schools: Albuquerque Public Schools' seven board districts (22-5-3(A)).
    expect(rows(capture('schools'), ALBUQUERQUE_SCHOOLS)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n): Row => [
        `Albuquerque Public Schools Board of Education, District ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:census:109441:district-${String(n)}`,
      ]),
    );

    // Special districts: a water and sanitation board of three (73-21-15(A)), nothing for an acequia
    // or a land grant, and a placeholder for a kind no block classifies.
    const districts = capture('special-districts/units');
    expect(rows(districts, WATER_SANITATION)).toEqual([
      [
        'Ranchos De Placitas Water and Sanitation District Board of Directors',
        'water-district-board',
        3,
        false,
        'county_approx:census:152499',
      ],
    ]);
    expect(officesOf(districts, ACEQUIA)).toEqual([]);
    expect(officesOf(districts, LAND_GRANT)).toEqual([]);
    const placeholder = officeByTitle(districts, SOLID_WASTE, 'Lea County Solid Waste Authority');
    expect([placeholder.office_type_id, placeholder.seats, placeholder.placeholder]).toEqual([
      'special-district-other',
      1,
      true,
    ]);
    expect(electionsOf(districts, placeholder.slug)).toEqual([]);

    // Courts: the district judges of the 1st and 5th judicial districts on their county unions.
    const courts = capture('courts');
    const unions = officesOf(courts, STATE)
      .filter((o) => o.district_key.startsWith('county_union:'))
      .map((o) => [o.title, o.office_type_id, o.seats, o.district_key])
      .sort(byFirst);
    expect(unions).toEqual([
      [
        'Judge of the Fifth Judicial District Court',
        'trial-judge',
        12,
        'county_union:NM:court-district-5',
      ],
      [
        'Judge of the First Judicial District Court',
        'trial-judge',
        11,
        'county_union:NM:court-district-1',
      ],
    ]);

    // Party: one jurisdiction per party in each captured county, its offices chosen at the
    // party's meetings (1-7-3(H)) with no election.
    const party = capture('party');
    expect(
      party.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j) => j.source_key)
        .sort(),
    ).toEqual([
      'party:NM:35001:democratic',
      'party:NM:35001:republican',
      'party:NM:35021:democratic',
      'party:NM:35021:republican',
    ]);
    const key = 'party:NM:35001:democratic';
    expect(
      officesOf(party, key)
        .map((o) => [o.title, o.office_type_id, o.seats, o.party_selection])
        .sort(byFirst),
    ).toEqual([
      [
        'Bernalillo County Democratic Party Central Committee Member',
        'party-committee',
        1,
        'party_meeting',
      ],
      [
        'Bernalillo County Democratic Party Convention Delegate',
        'party-precinct-committee',
        1,
        'party_meeting',
      ],
    ]);
    for (const office of officesOf(party, key)) {
      expect(electionsOf(party, office.slug), office.title).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    const counties = capture('counties');
    // The sheriff and assessor in 2026 and the clerk and treasurer in 2028 (art. X, sec. 2(A); the
    // 2026 proclamation's Bernalillo County block); the party filing day the second Tuesday of
    // March (1-8-26(B)), independents and write-ins the twenty-third day after the primary
    // (1-8-52(A), 1-8-66(A)).
    expect(datesOf(counties, BERNALILLO_COUNTY, 'Bernalillo County Sheriff')).toEqual(
      partisan('2026-06-02', '2026-11-03'),
    );
    expect(datesOf(counties, BERNALILLO_COUNTY, 'Bernalillo County Clerk')).toEqual(
      partisan('2028-06-06', '2028-11-07'),
    );
    expect(tracksByElection(counties, BERNALILLO_COUNTY, 'Bernalillo County Sheriff')).toEqual([
      ['2026-06-02', 'primary', [['party_primary', '2026-03-10', '2026-03-10']]],
      ['2026-06-02', 'primary', [['party_primary', '2026-03-10', '2026-03-10']]],
      [
        '2026-11-03',
        'general',
        [
          ['independent', '2026-06-25', '2026-06-25'],
          ['write_in', '2026-06-25', '2026-06-25'],
        ],
      ],
    ]);
    // By-district commissions carry no per-district year (D-923): no election.
    for (const office of officesOf(counties, BERNALILLO_COUNTY).filter(
      (o) => o.office_type_id === 'county-commission',
    )) {
      expect(electionsOf(counties, office.slug)).toEqual([]);
    }
    // Albuquerque's mayor at the regular local election of 2025 and 2029 (1-22-3(A)), the
    // declaration on the seventieth day before (1-22-7(A)) and the write-in on the sixty-third
    // (1-22-8.1(C)); Rio Rancho's at the municipal officer election of 3 March 2026
    // (1-22-3.1(A)), filing on the fifty-sixth and forty-ninth days before.
    const municipal = capture('municipal');
    expect(tracksByElection(municipal, ALBUQUERQUE, 'Albuquerque city Mayor')).toEqual([
      [
        '2025-11-04',
        'general',
        [
          ['nonpartisan', '2025-08-26', '2025-08-26'],
          ['write_in', '2025-09-02', '2025-09-02'],
        ],
      ],
      [
        '2029-11-06',
        'general',
        [
          ['nonpartisan', '2029-08-28', '2029-08-28'],
          ['write_in', '2029-09-04', '2029-09-04'],
        ],
      ],
    ]);
    expect(tracksByElection(municipal, RIO_RANCHO, 'Rio Rancho city Mayor')).toEqual([
      [
        '2026-03-03',
        'general',
        [
          ['nonpartisan', '2026-01-06', '2026-01-06'],
          ['write_in', '2026-01-13', '2026-01-13'],
        ],
      ],
    ]);
    // A water and sanitation board at every regular local election (1-22-3(A)).
    const districts = capture('special-districts/units');
    expect(
      datesOf(
        districts,
        WATER_SANITATION,
        'Ranchos De Placitas Water and Sanitation District Board of Directors',
      ),
    ).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // The PERA trustees: elections under the board's own rules (10-11-130(C)), so none.
    for (const office of officesOf(capture('statewide'), STATE).filter(
      (o) => o.office_type_id === 'pension-board',
    )) {
      expect(electionsOf(capture('statewide'), office.slug), office.title).toEqual([]);
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, { run }] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});
