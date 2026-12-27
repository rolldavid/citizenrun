// Tests for verified county combined-office ballot matching, multi-state joined-title splitting,
// person deduplication across combined offices, and California 2026 roster vs 2027 winner handover.
import { BOfficeholderSchema, BPersonSchema, BResultSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office } from '../../bundle/testing/rows.ts';
import { loadCountyCombinedOfficesSync } from '../../lib/county-combined-offices.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { deriveHolders } from '../derive/holders.ts';
import { caRosterCountyTermEnd, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';
import type { BodyOffice } from './bodies.ts';
import {
  canonicalRowOfficerFamily,
  matchCanonicalRowOfficers,
  type DirectoryOfficeRecord,
} from './directory-match.ts';
import type { DirectoryHolder } from './state.ts';

const CA_2026_ROSTER_URL = 'https://admin.cdn.sos.ca.gov/ca-roster/2026/counties.pdf';
const CA_2027_ROSTER_URL = 'https://admin.cdn.sos.ca.gov/ca-roster/2027/counties.pdf';

function makeCountyUnit(state: string, key: string, name: string): BJurisdiction {
  return {
    source_key: key,
    name,
    kind: 'county',
    state,
    census_id: null,
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

function makeSubUnit(
  state: string,
  kind: 'city' | 'township',
  key: string,
  name: string,
): BJurisdiction {
  return {
    source_key: key,
    name,
    kind,
    state,
    census_id: null,
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

function makeCaCountyOffices(
  countySlugPrefix: string,
  countyName: string,
  unitKey: string,
): {
  readonly offices: readonly BodyOffice[];
  readonly records: ReadonlyMap<string, DirectoryOfficeRecord>;
  readonly seats: ReadonlyMap<string, number>;
} {
  const defs: readonly (readonly [string, string, string])[] = [
    [`${countySlugPrefix}-sheriff`, 'sheriff', `${countyName} Sheriff`],
    [`${countySlugPrefix}-coroner`, 'county-row-other', `${countyName} Coroner`],
    [`${countySlugPrefix}-treasurer`, 'county-treasurer', `${countyName} Treasurer`],
    [`${countySlugPrefix}-tax-collector`, 'county-row-other', `${countyName} Tax Collector`],
    [`${countySlugPrefix}-auditor`, 'county-row-other', `${countyName} Auditor`],
    [`${countySlugPrefix}-assessor`, 'county-assessor', `${countyName} Assessor`],
    [`${countySlugPrefix}-clerk`, 'county-clerk', `${countyName} Clerk`],
    [`${countySlugPrefix}-recorder`, 'county-row-other', `${countyName} Recorder`],
    [
      `${countySlugPrefix}-public-administrator`,
      'county-row-other',
      `${countyName} Public Administrator`,
    ],
    [
      `${countySlugPrefix}-district-attorney`,
      'district-attorney',
      `${countyName} District Attorney`,
    ],
  ];
  const offices: BodyOffice[] = defs.map(([slug, officeTypeId]) => ({
    slug,
    jurisdictionKey: unitKey,
    officeTypeId,
    seats: 1,
    label: null,
  }));
  const records = new Map<string, DirectoryOfficeRecord>(
    defs.map(([slug, , title]) => [slug, { title, placeholder: false }]),
  );
  const seats = new Map<string, number>(defs.map(([slug]) => [slug, 1]));
  return { offices, records, seats };
}

function makeHolderRow(overrides: Partial<DirectoryHolder>): DirectoryHolder {
  return {
    directory: 'ca-roster',
    unit_name: 'Mendocino',
    unit_kind: 'county',
    office_title: 'Sheriff-Coroner',
    body_name: null,
    seat: null,
    name: 'Avery Holloway',
    first: 'Avery',
    middle: null,
    last: 'Holloway',
    suffix: null,
    role: null,
    term_start: null,
    term_end: null,
    body_size: null,
    term_years: null,
    meeting_schedule: null,
    body_page: null,
    unit_site: null,
    source_url: CA_2026_ROSTER_URL,
    quote: 'Sheriff-Coroner: Avery Holloway',
    read_on: '2026-12-26',
    ...overrides,
  };
}

describe('county combined office title matching', () => {
  const combinedOffices = loadCountyCombinedOfficesSync();

  it('recognizes all four printed forms of Treasurer/Tax Collector', () => {
    const forms = [
      'Treasurer/Tax Collector',
      'Treasurer / Tax Collector',
      'Treasurer-Tax Collector',
      'Treasurer and Tax Collector',
    ];
    for (const form of forms) {
      expect(canonicalRowOfficerFamily(form), form).toBe('treasurer');
    }

    const mendocino = makeCaCountyOffices(
      'ca-mendocino-county',
      'Mendocino County',
      'census:060450',
    );
    for (const form of forms) {
      expect(
        matchCanonicalRowOfficers({
          officeTitle: form,
          seat: null,
          unitName: 'Mendocino County',
          unitState: 'CA',
          unitKind: 'county',
          asOf: '2026-12-26',
          unitOffices: mendocino.offices,
          records: mendocino.records,
          combinedOffices,
        }),
        form,
      ).toEqual({
        matches: [
          { slug: 'ca-mendocino-county-treasurer', seat: null },
          { slug: 'ca-mendocino-county-tax-collector', seat: null },
        ],
      });
    }
  });

  it('fans out Mendocino Sheriff-Coroner and post-split Treasurer/Tax Collector without duplicating people or bleeding into Auditor', () => {
    const unitKey = 'census:060450';
    const unit = makeCountyUnit('CA', unitKey, 'Mendocino County');
    const mendocino = makeCaCountyOffices('ca-mendocino-county', 'Mendocino County', unitKey);

    const rows: DirectoryHolder[] = [
      makeHolderRow({
        office_title: 'Sheriff-Coroner',
        name: 'Avery Holloway',
        first: 'Avery',
        last: 'Holloway',
        quote: 'Sheriff-Coroner: Avery Holloway',
      }),
      makeHolderRow({
        office_title: 'Treasurer/Tax Collector',
        name: 'Morgan Delacruz',
        first: 'Morgan',
        last: 'Delacruz',
        quote: 'Treasurer/Tax Collector: Morgan Delacruz',
      }),
      makeHolderRow({
        office_title: 'Auditor-Controller',
        name: 'Jordan Takahashi',
        first: 'Jordan',
        last: 'Takahashi',
        quote: 'Auditor-Controller: Jordan Takahashi',
      }),
      makeHolderRow({
        office_title: 'County Clerk-Recorder',
        name: 'Casey Lindqvist',
        first: 'Casey',
        last: 'Lindqvist',
        quote: 'County Clerk-Recorder: Casey Lindqvist',
      }),
    ];

    const placed = placeDirectoryRows({
      rows,
      units: [unit],
      offices: mendocino.offices,
      records: mendocino.records,
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
      combinedOffices,
    });

    const merged = mergeRosterHolders({
      officeholders: [],
      people: [],
      seats: mendocino.seats,
      holdings: placed.holdings,
      derived: [],
    });

    const byOffice = new Map(
      merged.officeholders.map((h) => [
        h.office_key,
        { holder: h, person: merged.people.find((p) => p.source_key === h.person_key) },
      ]),
    );

    // Sheriff-Coroner seats both Sheriff and Coroner with a single shared BPerson.
    expect(byOffice.get('ca-mendocino-county-sheriff')?.person?.name).toBe('Avery Holloway');
    expect(byOffice.get('ca-mendocino-county-coroner')?.person?.name).toBe('Avery Holloway');
    expect(byOffice.get('ca-mendocino-county-sheriff')?.holder.person_key).toBe(
      byOffice.get('ca-mendocino-county-coroner')?.holder.person_key,
    );

    // After Mendocino's July 5, 2026 split, Treasurer/Tax Collector seats Treasurer + Tax Collector
    // with one shared BPerson, while Auditor-Controller holds Auditor separately.
    expect(byOffice.get('ca-mendocino-county-treasurer')?.person?.name).toBe('Morgan Delacruz');
    expect(byOffice.get('ca-mendocino-county-tax-collector')?.person?.name).toBe('Morgan Delacruz');
    expect(byOffice.get('ca-mendocino-county-treasurer')?.holder.person_key).toBe(
      byOffice.get('ca-mendocino-county-tax-collector')?.holder.person_key,
    );
    expect(byOffice.get('ca-mendocino-county-auditor')?.person?.name).toBe('Jordan Takahashi');
    expect(byOffice.get('ca-mendocino-county-auditor')?.holder.person_key).not.toBe(
      byOffice.get('ca-mendocino-county-treasurer')?.holder.person_key,
    );

    // Mendocino Assessor-Clerk-Recorder seats all three under one shared BPerson.
    expect(byOffice.get('ca-mendocino-county-assessor')?.person?.name).toBe('Casey Lindqvist');
    expect(byOffice.get('ca-mendocino-county-clerk')?.person?.name).toBe('Casey Lindqvist');
    expect(byOffice.get('ca-mendocino-county-recorder')?.person?.name).toBe('Casey Lindqvist');
    expect(byOffice.get('ca-mendocino-county-assessor')?.holder.person_key).toBe(
      byOffice.get('ca-mendocino-county-recorder')?.holder.person_key,
    );

    // 4 distinct officers seated across 8 offices — zero duplicate BPerson rows.
    expect(merged.officeholders).toHaveLength(8);
    expect(merged.people).toHaveLength(4);
    expect(placed.telemetry[0]?.matchRate).toBe(1);
  });

  it('respects Mendocino pre-split combined Auditor-Controller-Treasurer-Tax Collector before July 5, 2026', () => {
    const mendocino = makeCaCountyOffices(
      'ca-mendocino-county',
      'Mendocino County',
      'census:060450',
    );
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Treasurer/Tax Collector',
        seat: null,
        unitName: 'Mendocino County',
        unitState: 'CA',
        unitKind: 'county',
        asOf: '2026-06-01',
        unitOffices: mendocino.offices,
        records: mendocino.records,
        combinedOffices,
      }),
    ).toEqual({
      matches: [
        { slug: 'ca-mendocino-county-auditor', seat: null },
        { slug: 'ca-mendocino-county-treasurer', seat: null },
        { slug: 'ca-mendocino-county-tax-collector', seat: null },
      ],
    });
  });

  it('reuses an existing prior-stage Sheriff person_key when fanning out Sheriff-Coroner to Coroner', () => {
    const unitKey = 'census:060450';
    const unit = makeCountyUnit('CA', unitKey, 'Mendocino County');
    const mendocino = makeCaCountyOffices('ca-mendocino-county', 'Mendocino County', unitKey);

    const existingPerson = BPersonSchema.parse({
      source_key: 'roster:ca-mendocino-county-sheriff:holloway|avery',
      slug: 'avery-holloway-1',
      name: 'Avery Holloway',
      first_name: 'Avery',
      middle_name: null,
      last_name: 'Holloway',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: {
        created_by: 'bundle',
        key: 'roster:ca-mendocino-county-sheriff:holloway|avery',
        datasets: ['crawl'],
      },
    });
    const existingSheriff = BOfficeholderSchema.parse({
      source_key: 'ca-mendocino-county-sheriff|roster:ca-mendocino-county-sheriff:holloway|avery|',
      office_key: 'ca-mendocino-county-sheriff',
      person_key: existingPerson.source_key,
      seat_label: null,
      since: null,
      until: null,
      term_end: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://www.calsheriffs.org/sheriffs-directory/',
          quote: 'Mendocino … Sheriff … Avery Holloway',
          confidence: 'medium',
          checked_at: '2026-12-20T00:00:00.000Z',
        },
      },
    });

    const placed = placeDirectoryRows({
      rows: [makeHolderRow({ office_title: 'Sheriff-Coroner' })],
      units: [unit],
      offices: mendocino.offices,
      records: mendocino.records,
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
      combinedOffices,
    });
    const merged = mergeRosterHolders({
      officeholders: [existingSheriff],
      people: [existingPerson],
      seats: mendocino.seats,
      holdings: placed.holdings,
      derived: [],
    });

    expect(merged.people).toHaveLength(1);
    expect(merged.officeholders).toHaveLength(2);
    const sheriff = merged.officeholders.find(
      (h) => h.office_key === 'ca-mendocino-county-sheriff',
    );
    const coroner = merged.officeholders.find(
      (h) => h.office_key === 'ca-mendocino-county-coroner',
    );
    expect(sheriff?.field_meta['person']?.confidence).toBe('high');
    expect(coroner?.person_key).toBe(existingPerson.source_key);
  });

  it('refuses Treasurer/Tax Collector in all ten California counties without an elected treasurer', () => {
    const appointedCounties = [
      'Alpine',
      'Glenn',
      'Kings',
      'Los Angeles',
      'Marin',
      'Mono',
      'Sacramento',
      'Santa Clara',
      'Tulare',
      'Yolo',
    ];
    for (const county of appointedCounties) {
      const slug = `ca-${county.toLowerCase().replace(/\s+/gu, '-')}-county`;
      const unitKey = `census:${slug}`;
      const model = makeCaCountyOffices(slug, `${county} County`, unitKey);
      const placed = placeDirectoryRows({
        rows: [
          makeHolderRow({
            unit_name: county,
            office_title: 'Treasurer/Tax Collector',
            name: 'Taylor Vance',
            first: 'Taylor',
            last: 'Vance',
            quote: 'Treasurer/Tax Collector: Taylor Vance',
          }),
        ],
        units: [makeCountyUnit('CA', unitKey, `${county} County`)],
        offices: model.offices,
        records: model.records,
        checkedAt: '2026-12-26T12:00:00.000Z',
        today: '2026-12-26',
        combinedOffices,
      });
      expect(placed.holdings, county).toHaveLength(0);
    }

    // In Tulare County, Auditor-Controller combines Auditor + Tax Collector, never Treasurer.
    const tulare = makeCaCountyOffices('ca-tulare-county', 'Tulare County', 'census:061070');
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Auditor-Controller',
        seat: null,
        unitName: 'Tulare County',
        unitState: 'CA',
        unitKind: 'county',
        asOf: '2026-12-26',
        unitOffices: tulare.offices,
        records: tulare.records,
        combinedOffices,
      }),
    ).toEqual({
      matches: [
        { slug: 'ca-tulare-county-auditor', seat: null },
        { slug: 'ca-tulare-county-tax-collector', seat: null },
      ],
    });
  });

  it('refuses Coroner fan-out for Sheriff-Coroner in non-coroner and separate-coroner counties, and without table proof', () => {
    // Non-coroner county (Ventura) and separate-coroner county (San Mateo): Sheriff-Coroner seats ONLY Sheriff.
    for (const county of ['Ventura', 'San Diego', 'San Mateo', 'Calaveras', 'Inyo']) {
      const slug = `ca-${county.toLowerCase().replace(/\s+/gu, '-')}-county`;
      const unitKey = `census:${slug}`;
      const model = makeCaCountyOffices(slug, `${county} County`, unitKey);
      const placed = placeDirectoryRows({
        rows: [
          makeHolderRow({
            unit_name: county,
            office_title: 'Sheriff-Coroner',
            name: 'Riley Mercer',
            first: 'Riley',
            last: 'Mercer',
            quote: 'Sheriff-Coroner: Riley Mercer',
          }),
        ],
        units: [makeCountyUnit('CA', unitKey, `${county} County`)],
        offices: model.offices,
        records: model.records,
        checkedAt: '2026-12-26T12:00:00.000Z',
        today: '2026-12-26',
        combinedOffices,
      });
      expect(
        placed.holdings.map((h) => h.officeKey),
        county,
      ).toEqual([`${slug}-sheriff`]);
    }

    // Separate Coroner in San Mateo still matches an explicit Coroner row.
    const sanMateo = makeCaCountyOffices(
      'ca-san-mateo-county',
      'San Mateo County',
      'census:060810',
    );
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Coroner',
        seat: null,
        unitName: 'San Mateo County',
        unitState: 'CA',
        unitKind: 'county',
        asOf: '2026-12-26',
        unitOffices: sanMateo.offices,
        records: sanMateo.records,
        combinedOffices,
      }),
    ).toEqual({ matches: [{ slug: 'ca-san-mateo-county-coroner', seat: null }] });

    // Without a verified county table entry, Sheriff-Coroner NEVER splits blindly onto Coroner.
    const uncovered = makeCaCountyOffices('zz-demo-county', 'Demo County', 'census:990010');
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Sheriff-Coroner',
        seat: null,
        unitName: 'Demo County',
        unitState: 'ZZ',
        unitKind: 'county',
        asOf: '2026-12-26',
        unitOffices: uncovered.offices,
        records: uncovered.records,
        combinedOffices,
      }),
    ).toBeNull();
  });

  it('handles Alpine County split Clerk/Recorder role qualifiers and Assessor-Recorder fan-out', () => {
    const unitKey = 'census:060030';
    const unit = makeCountyUnit('CA', unitKey, 'Alpine County');
    const alpine = makeCaCountyOffices('ca-alpine-county', 'Alpine County', unitKey);

    const placed = placeDirectoryRows({
      rows: [
        makeHolderRow({
          unit_name: 'Alpine',
          office_title: 'County Clerk-Recorder',
          name: 'Quinn Halstead',
          first: 'Quinn',
          last: 'Halstead',
          role: 'County Clerk',
          quote: 'County Clerk-Recorder: Quinn Halstead, County Clerk',
        }),
        makeHolderRow({
          unit_name: 'Alpine',
          office_title: 'County Clerk-Recorder',
          name: 'Rowan Abbott',
          first: 'Rowan',
          last: 'Abbott',
          role: 'Recorder',
          quote: 'County Clerk-Recorder: Rowan Abbott, Recorder',
        }),
        makeHolderRow({
          unit_name: 'Alpine',
          office_title: 'Auditor-Controller',
          name: 'Parker Finch',
          first: 'Parker',
          last: 'Finch',
          role: 'Director of Finance',
          quote: 'Auditor-Controller: Parker Finch, Director of Finance',
        }),
      ],
      units: [unit],
      offices: alpine.offices,
      records: alpine.records,
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
      combinedOffices,
    });

    expect(
      placed.holdings
        .map((h): readonly [string, string] => [h.officeKey, h.name])
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toEqual([
      ['ca-alpine-county-assessor', 'Rowan Abbott'],
      ['ca-alpine-county-clerk', 'Quinn Halstead'],
      ['ca-alpine-county-recorder', 'Rowan Abbott'],
    ]);
  });

  it('ensures a 2026 California Roster row does not beat a 2026 certified winner starting January 4, 2027', () => {
    expect(caRosterCountyTermEnd(CA_2026_ROSTER_URL)).toBe('2027-01-03');
    expect(caRosterCountyTermEnd(CA_2027_ROSTER_URL)).toBeNull();

    const unitKey = 'census:060450';
    const unit = makeCountyUnit('CA', unitKey, 'Mendocino County');
    const mendocino = makeCaCountyOffices('ca-mendocino-county', 'Mendocino County', unitKey);

    const rosterRow = makeHolderRow({
      office_title: 'Treasurer/Tax Collector',
      name: 'Morgan Delacruz',
      first: 'Morgan',
      last: 'Delacruz',
      read_on: '2027-01-05',
      source_url: CA_2026_ROSTER_URL,
      quote: 'Treasurer/Tax Collector: Morgan Delacruz',
    });

    // Before handover (2027-01-03): 2026 roster row is still current (not marked ended).
    const beforeHandover = placeDirectoryRows({
      rows: [{ ...rosterRow, read_on: '2027-01-03' }],
      units: [unit],
      offices: mendocino.offices,
      records: mendocino.records,
      checkedAt: '2027-01-03T12:00:00.000Z',
      today: '2027-01-03',
      combinedOffices,
    });
    expect(beforeHandover.holdings).toHaveLength(2);
    expect(beforeHandover.holdings.every((h) => h.termEndedOn === undefined)).toBe(true);

    // On/after handover (2027-01-05): 2026 roster row is held past 2027-01-03.
    const afterHandover = placeDirectoryRows({
      rows: [rosterRow],
      units: [unit],
      offices: mendocino.offices,
      records: mendocino.records,
      checkedAt: '2027-01-05T12:00:00.000Z',
      today: '2027-01-05',
      combinedOffices,
    });
    expect(afterHandover.holdings).toHaveLength(2);
    expect(afterHandover.holdings.every((h) => h.termEndedOn === '2027-01-03')).toBe(true);

    // Stage 9 merge: a non-held 2027 winner already on the office supersedes the held 2026 roster row.
    const winnerPerson = BPersonSchema.parse({
      source_key: 'result:ca-mendocino-county-treasurer:chen|elena',
      slug: 'elena-chen-1',
      name: 'Elena Chen',
      first_name: 'Elena',
      middle_name: null,
      last_name: 'Chen',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: {
        created_by: 'bundle',
        key: 'result:ca-mendocino-county-treasurer:chen|elena',
        datasets: ['results'],
      },
    });
    const seatedWinner = BOfficeholderSchema.parse({
      source_key:
        'ca-mendocino-county-treasurer|result:ca-mendocino-county-treasurer:chen|elena|2027-01-04',
      office_key: 'ca-mendocino-county-treasurer',
      person_key: winnerPerson.source_key,
      seat_label: null,
      since: '2027-01-04',
      until: null,
      term_end: '2031-01-06',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: {
          source_url: 'https://elections.cdn.sos.ca.gov/2026/mendocino.pdf',
          quote: 'Treasurer-Tax Collector: Elena Chen (Winner)',
          confidence: 'high',
          checked_at: '2026-12-15T00:00:00.000Z',
        },
      },
    });

    const stage9Merged = mergeRosterHolders({
      officeholders: [seatedWinner],
      people: [winnerPerson],
      seats: mendocino.seats,
      holdings: afterHandover.holdings,
      derived: [],
    });
    const treasAfterStage9 = stage9Merged.officeholders.filter(
      (h) => h.office_key === 'ca-mendocino-county-treasurer',
    );
    expect(treasAfterStage9).toHaveLength(1);
    expect(treasAfterStage9[0]?.person_key).toBe(winnerPerson.source_key);

    // Stage 10 deriveHolders: even if Stage 9 placed the 2026 roster row first (checked on
    // 2027-01-05), a certified 2026 winner starting January 4, 2027 replaces the 2026 roster row.
    const rosterOnlyStage9 = mergeRosterHolders({
      officeholders: [],
      people: [],
      seats: mendocino.seats,
      holdings: afterHandover.holdings,
      derived: [],
    });
    const treasurerOffice: BOffice = office('ca-mendocino-county-treasurer', {
      jurisdiction_key: unitKey,
      office_type_id: 'county-treasurer',
      title: 'Mendocino County Treasurer',
      seats: 1,
      term_years: 4,
      partisan: false,
      placeholder: false,
    });
    const caTermStart: TermStartRule = {
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'mon',
      year_offset: 1,
    };
    const certified2026Result: BResult = BResultSchema.parse({
      source_key: 'ca-mendocino-county-treasurer|2026-11-03|general|',
      election_key: null,
      office_key: 'ca-mendocino-county-treasurer',
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 25000,
      winner_votes: 15000,
      margin_votes: 5000,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      takes_office_on: null,
      takes_office_basis: null,
      certified: true,
      candidates: [
        { name: 'Elena Chen', party: null, votes: 15000, winner: true },
        { name: 'Morgan Delacruz', party: null, votes: 10000, winner: false },
      ],
      source_url: 'https://elections.cdn.sos.ca.gov/2026/mendocino.pdf',
      checked_at: '2026-12-15T00:00:00.000Z',
    });

    const derived = deriveHolders({
      today: '2027-01-05',
      state: 'CA',
      offices: [treasurerOffice],
      termStarts: new Map([[treasurerOffice.slug, caTermStart]]),
      results: [certified2026Result],
      resultsCheckedAt: '2026-12-15T00:00:00.000Z',
      datasetOf: () => 'ca-county-results',
      holders: rosterOnlyStage9.officeholders,
      people: new Map(rosterOnlyStage9.people.map((p) => [p.source_key, p])),
    });

    const derivedWinner = derived.officeholders.find(
      (h) => h.office_key === 'ca-mendocino-county-treasurer' && h.until === null,
    );
    expect(derivedWinner).toBeDefined();
    expect(derivedWinner?.since).toBe('2027-01-04');
    const derivedPerson = derived.people.find((p) => p.source_key === derivedWinner?.person_key);
    expect(derivedPerson?.name).toBe('Elena Chen');

    // After the 60-day hold window (2027-03-05), the 2026 roster row expires completely.
    const expired = placeDirectoryRows({
      rows: [{ ...rosterRow, read_on: '2027-03-05' }],
      units: [unit],
      offices: mendocino.offices,
      records: mendocino.records,
      checkedAt: '2027-03-05T12:00:00.000Z',
      today: '2027-03-05',
      combinedOffices,
    });
    expect(expired.holdings).toHaveLength(0);
    expect(expired.counts['not_current']).toBe(1);
  });

  it('splits multi-state combined titles (ND, WI, MN, OH, PA) only when each part finds one unique office, preferring whole titles first', () => {
    // 1. North Dakota township Clerk-Treasurer -> separate Clerk and Treasurer offices (1 shared BPerson).
    const ndUnitKey = 'census:380710';
    const ndUnit = makeSubUnit('ND', 'township', ndUnitKey, 'Bartlett township');
    const ndOffices: BodyOffice[] = [
      {
        slug: 'nd-bartlett-township-clerk',
        jurisdictionKey: ndUnitKey,
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'nd-bartlett-township-treasurer',
        jurisdictionKey: ndUnitKey,
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
    ];
    const ndRecords = new Map<string, DirectoryOfficeRecord>([
      ['nd-bartlett-township-clerk', { title: 'Bartlett township Clerk', placeholder: false }],
      [
        'nd-bartlett-township-treasurer',
        { title: 'Bartlett township Treasurer', placeholder: false },
      ],
    ]);
    const ndPlaced = placeDirectoryRows({
      rows: [
        makeHolderRow({
          directory: 'nd-ramsey-townships',
          unit_name: 'Bartlett township',
          unit_kind: 'township',
          office_title: 'Clerk-Treasurer',
          name: 'Devon Solberg',
          first: 'Devon',
          last: 'Solberg',
          source_url: 'https://www.co.ramsey.nd.us/townships',
          quote: 'Bartlett: Clerk-Treasurer Devon Solberg',
        }),
      ],
      units: [ndUnit],
      offices: ndOffices,
      records: ndRecords,
      checkedAt: '2026-12-26T12:00:00.000Z',
      today: '2026-12-26',
      combinedOffices,
    });
    const ndMerged = mergeRosterHolders({
      officeholders: [],
      people: [],
      seats: new Map(ndOffices.map((o) => [o.slug, 1])),
      holdings: ndPlaced.holdings,
      derived: [],
    });
    expect(ndMerged.officeholders.map((h) => h.office_key).sort()).toEqual([
      'nd-bartlett-township-clerk',
      'nd-bartlett-township-treasurer',
    ]);
    expect(ndMerged.people).toHaveLength(1);

    // 2. North Dakota city Auditor-Treasurer -> separate Auditor and Treasurer offices.
    const ndCityKey = 'census:380711';
    const ndCityOffices: BodyOffice[] = [
      {
        slug: 'nd-starkweather-city-auditor',
        jurisdictionKey: ndCityKey,
        officeTypeId: 'city-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'nd-starkweather-city-treasurer',
        jurisdictionKey: ndCityKey,
        officeTypeId: 'city-officer',
        seats: 1,
        label: null,
      },
    ];
    const ndCityRecords = new Map<string, DirectoryOfficeRecord>([
      ['nd-starkweather-city-auditor', { title: 'Starkweather city Auditor', placeholder: false }],
      [
        'nd-starkweather-city-treasurer',
        { title: 'Starkweather city Treasurer', placeholder: false },
      ],
    ]);
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Auditor-Treasurer',
        seat: null,
        unitName: 'Starkweather city',
        unitState: 'ND',
        unitKind: 'city',
        unitOffices: ndCityOffices,
        records: ndCityRecords,
        combinedOffices,
      }),
    ).toEqual({
      matches: [
        { slug: 'nd-starkweather-city-auditor', seat: null },
        { slug: 'nd-starkweather-city-treasurer', seat: null },
      ],
    });

    // 3. Ohio village with a single combined Clerk-Treasurer office: whole title matches first.
    const ohOffices: BodyOffice[] = [
      {
        slug: 'oh-hanoverton-village-clerk-treasurer',
        jurisdictionKey: 'census:390001',
        officeTypeId: 'city-officer',
        seats: 1,
        label: null,
      },
    ];
    const ohRecords = new Map<string, DirectoryOfficeRecord>([
      [
        'oh-hanoverton-village-clerk-treasurer',
        { title: 'Hanoverton village Clerk-Treasurer', placeholder: false },
      ],
    ]);
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Clerk-Treasurer',
        seat: null,
        unitName: 'Hanoverton village',
        unitState: 'OH',
        unitKind: 'city',
        unitOffices: ohOffices,
        records: ohRecords,
        combinedOffices,
      }),
    ).toEqual({
      matches: [{ slug: 'oh-hanoverton-village-clerk-treasurer', seat: null }],
    });

    // 4. Ambiguous Wisconsin unit where one part fits two offices (or lacks Treasurer): stays out.
    const wiAmbiguousOffices: BodyOffice[] = [
      {
        slug: 'wi-demo-town-clerk-1',
        jurisdictionKey: 'census:550001',
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'wi-demo-town-clerk-2',
        jurisdictionKey: 'census:550001',
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
      {
        slug: 'wi-demo-town-treasurer',
        jurisdictionKey: 'census:550001',
        officeTypeId: 'township-officer',
        seats: 1,
        label: null,
      },
    ];
    const wiAmbiguousRecords = new Map<string, DirectoryOfficeRecord>([
      ['wi-demo-town-clerk-1', { title: 'Demo town Clerk', placeholder: false }],
      ['wi-demo-town-clerk-2', { title: 'Demo town Town Clerk', placeholder: false }],
      ['wi-demo-town-treasurer', { title: 'Demo town Treasurer', placeholder: false }],
    ]);
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Clerk-Treasurer',
        seat: null,
        unitName: 'Demo town',
        unitState: 'WI',
        unitKind: 'township',
        unitOffices: wiAmbiguousOffices,
        records: wiAmbiguousRecords,
        combinedOffices,
      }),
    ).toBeNull();

    // 5. Pennsylvania Prothonotary and Clerk of Courts: whole title when combined, split when separate.
    const paCombinedOffices: BodyOffice[] = [
      {
        slug: 'pa-adams-county-prothonotary-clerk',
        jurisdictionKey: 'census:420010',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
    ];
    const paCombinedRecords = new Map<string, DirectoryOfficeRecord>([
      [
        'pa-adams-county-prothonotary-clerk',
        { title: 'Adams County Prothonotary and Clerk of Courts', placeholder: false },
      ],
    ]);
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Prothonotary and Clerk of Courts',
        seat: null,
        unitName: 'Adams County',
        unitState: 'PA',
        unitKind: 'county',
        unitOffices: paCombinedOffices,
        records: paCombinedRecords,
        combinedOffices,
      }),
    ).toEqual({
      matches: [{ slug: 'pa-adams-county-prothonotary-clerk', seat: null }],
    });

    const paSeparateOffices: BodyOffice[] = [
      {
        slug: 'pa-bucks-county-prothonotary',
        jurisdictionKey: 'census:420170',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
      {
        slug: 'pa-bucks-county-clerk-of-courts',
        jurisdictionKey: 'census:420170',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
    ];
    const paSeparateRecords = new Map<string, DirectoryOfficeRecord>([
      ['pa-bucks-county-prothonotary', { title: 'Bucks County Prothonotary', placeholder: false }],
      [
        'pa-bucks-county-clerk-of-courts',
        { title: 'Bucks County Clerk of Courts', placeholder: false },
      ],
    ]);
    expect(
      matchCanonicalRowOfficers({
        officeTitle: 'Prothonotary and Clerk of Courts',
        seat: null,
        unitName: 'Bucks County',
        unitState: 'PA',
        unitKind: 'county',
        unitOffices: paSeparateOffices,
        records: paSeparateRecords,
        combinedOffices,
      }),
    ).toEqual({
      matches: [
        { slug: 'pa-bucks-county-prothonotary', seat: null },
        { slug: 'pa-bucks-county-clerk-of-courts', seat: null },
      ],
    });
  });
});
