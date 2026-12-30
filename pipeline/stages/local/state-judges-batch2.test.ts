import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { dataDir } from '../../lib/paths.ts';
import {
  MN_CFB_OFFICIALS,
  MN_CFB_VIEWER_URL,
} from '../../sources/state-local-rosters/mn-cfb-officials.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { AZ_MARICOPA_JUDGES } from '../../sources/state-local-rosters/az-maricopa-judges.ts';
import { GA_APPELLATE_JUDGES } from '../../sources/state-local-rosters/ga-appellate-judges.ts';
import { GA_SUPERIOR_JUDGES } from '../../sources/state-local-rosters/ga-superior-judges.ts';
import { IL_COOK_CIRCUIT_JUDGES } from '../../sources/state-local-rosters/il-cook-circuit-judges.ts';
import {
  IL_SBE_JUDICIAL_PDF_URL,
  IL_SBE_OFFICIALS,
} from '../../sources/state-local-rosters/il-sbe-officials.ts';
import {
  IN_COURTS_JUDGES,
  IN_COURTS_PDF_URL,
  parseInCourtsPages,
} from '../../sources/state-local-rosters/in-courts-judges.ts';
import { MD_MSA_CIRCUIT_JUDGES } from '../../sources/state-local-rosters/md-msa-circuit-judges.ts';
import { NE_JUDICIAL_JUDGES } from '../../sources/state-local-rosters/ne-judicial-judges.ts';
import { OR_JUDGES, OR_JUDGES_PAGE_URL } from '../../sources/state-local-rosters/or-judges.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  hasStateJudgeBatch2,
  isStateJudgeBatch2Directory,
  stateJudgeSeatsBatch2,
} from './state-judges-batch2.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

function makeOffice(overrides: Partial<BOffice>): BOffice {
  return {
    slug: 'or/supreme-court-justice',
    source_key: 'or/supreme-court-justice',
    jurisdiction_key: 'state:OR',
    district_key: null,
    office_type_id: 'state-appellate-judge',
    title: 'Justice of the Oregon Supreme Court',
    seats: 7,
    body_size: 7,
    term_years: 6,
    partisan: false,
    placeholder: false,
    ...overrides,
  } as BOffice;
}

function makeRef(overrides: Partial<OfficeRefRow>): OfficeRefRow {
  return {
    slug: 'or/supreme-court-justice',
    jurisdiction_key: 'state:OR',
    jurisdiction_kind: 'state',
    district_key: null,
    county_geoid: null,
    office_type_id: 'state-appellate-judge',
    template_key: 'supreme-court-justice',
    origin: 's04-expand',
    seats: 7,
    body_size: 7,
    template_seats: 7,
    term_years: 6,
    partisan: false,
    party: null,
    stagger_group: null,
    schedule: 'or_court_judicial',
    track_set: 'or_court_judicial',
    ...overrides,
  } as OfficeRefRow;
}

function makeRow(overrides: Partial<DirectoryHolder>): DirectoryHolder {
  return {
    directory: OR_JUDGES.key,
    unit_name: 'Oregon',
    unit_kind: null,
    office_title: 'Justice of the Oregon Supreme Court',
    body_name: null,
    seat: 'Position 1',
    name: 'Avery M. Holloway',
    first: 'Avery',
    middle: 'M.',
    last: 'Holloway',
    suffix: null,
    role: 'Supreme Court Chief Justice',
    term_start: null,
    term_end: '2031-01-06',
    term_years: null,
    body_size: null,
    meeting_schedule: null,
    unit_site: null,
    body_page: null,
    source_url: OR_JUDGES_PAGE_URL,
    quote: 'Justice of the Oregon Supreme Court | Avery M. Holloway',
    read_on: '2026-12-22',
    ...overrides,
  };
}

describe('state-judges-batch2 placer', () => {
  it('recognizes registered batch-2 directory keys and states', () => {
    expect(isStateJudgeBatch2Directory(OR_JUDGES.key)).toBe(true);
    expect(isStateJudgeBatch2Directory(AZ_MARICOPA_JUDGES.key)).toBe(true);
    expect(isStateJudgeBatch2Directory(NE_JUDICIAL_JUDGES.key)).toBe(true);
    expect(isStateJudgeBatch2Directory('unrelated-dir')).toBe(false);
    expect(hasStateJudgeBatch2('OR')).toBe(true);
    expect(hasStateJudgeBatch2('NE')).toBe(true);
    expect(hasStateJudgeBatch2('FL')).toBe(true);
    expect(hasStateJudgeBatch2('CA')).toBe(true);
    expect(hasStateJudgeBatch2('RI')).toBe(false);
  });

  it('places state-level judicial rows onto exact non-placeholder offices with termEnd', () => {
    const office = makeOffice({});
    const ref = makeRef({});
    const read: RosterRead<StoredDirectories> = {
      state: 'OR',
      source: 'directories',
      read_on: '2026-12-22',
      read_at: '2026-12-22T12:00:00.000Z',
      payload: {
        outcomes: { [OR_JUDGES.key]: 'ok' },
        rows: [
          makeRow({}),
          makeRow({
            name: 'Jordan Hale',
            first: 'Jordan',
            middle: null,
            last: 'Hale',
            term_end: null,
          }),
        ],
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-22T18:00:00.000Z'),
      refs: [ref],
      records: new Map([[office.slug, office]]),
      units: [],
      blocked: new Set(),
    });
    expect(placed).toHaveLength(2);
    expect(placed[0]?.officeKey).toBe('or/supreme-court-justice');
    expect(placed[0]?.termEnd).toBe('2031-01-06');
    expect(placed[0]?.termEndProof).not.toBeNull();
    expect(placed[1]?.termEnd).toBeNull();
  });

  it('places county-level judicial rows and refuses to overfill seats or touch placeholders', () => {
    const maricopaOffice = makeOffice({
      slug: 'az/maricopa-county/superior-court-judge',
      source_key: 'az/maricopa-county/superior-court-judge',
      jurisdiction_key: 'census:040013',
      office_type_id: 'trial-judge',
      title: 'Judge of the Superior Court, Maricopa County',
      seats: 1,
      body_size: 1,
    });
    const maricopaRef = makeRef({
      slug: maricopaOffice.slug,
      jurisdiction_key: 'census:040013',
      jurisdiction_kind: 'county',
      office_type_id: 'trial-judge',
      seats: 1,
      body_size: 1,
      template_seats: 1,
    });
    const units: BJurisdiction[] = [
      {
        source_key: 'census:040013',
        state: 'AZ',
        kind: 'county',
        name: 'Maricopa County',
        census_active: true,
      } as BJurisdiction,
    ];

    const overfilledRead: RosterRead<StoredDirectories> = {
      state: 'AZ',
      source: 'directories',
      read_on: '2026-12-22',
      read_at: '2026-12-22T12:00:00.000Z',
      payload: {
        outcomes: { [AZ_MARICOPA_JUDGES.key]: 'ok' },
        rows: [
          makeRow({
            directory: AZ_MARICOPA_JUDGES.key,
            unit_name: 'Maricopa County',
            unit_kind: 'county',
            office_title: 'Judge of the Superior Court, Maricopa County',
            name: 'Avery Bennett',
            first: 'Avery',
            last: 'Bennett',
          }),
          makeRow({
            directory: AZ_MARICOPA_JUDGES.key,
            unit_name: 'Maricopa County',
            unit_kind: 'county',
            office_title: 'Judge of the Superior Court, Maricopa County',
            name: 'Casey Mercer',
            first: 'Casey',
            last: 'Mercer',
          }),
        ],
      },
    };

    // 2 judges > 1 seat -> skipped cleanly
    expect(
      stateJudgeSeatsBatch2({
        read: overfilledRead,
        now: new Date('2026-12-22T18:00:00.000Z'),
        refs: [maricopaRef],
        records: new Map([[maricopaOffice.slug, maricopaOffice]]),
        units,
        blocked: new Set(),
      }),
    ).toEqual([]);

    // 1 judge <= 1 seat -> placed cleanly
    const [firstRow] = overfilledRead.payload.rows;
    if (!firstRow) throw new Error('expected first row');
    const singleRead: RosterRead<StoredDirectories> = {
      ...overfilledRead,
      payload: {
        ...overfilledRead.payload,
        rows: [firstRow],
      },
    };
    const placed = stateJudgeSeatsBatch2({
      read: singleRead,
      now: new Date('2026-12-22T18:00:00.000Z'),
      refs: [maricopaRef],
      records: new Map([[maricopaOffice.slug, maricopaOffice]]),
      units,
      blocked: new Set(),
    });
    expect(placed).toHaveLength(1);
    expect(placed[0]?.name).toBe('Avery Bennett');
  });

  it('places Nebraska Supreme, Appeals (including legacy District titles), District, County, and Juvenile judges', () => {
    const neOffices: BOffice[] = [
      makeOffice({
        slug: 'ne/chief-justice',
        source_key: 'ne/chief-justice',
        jurisdiction_key: 'state:NE',
        office_type_id: 'state-appellate-judge',
        title: 'Chief Justice of the Nebraska Supreme Court',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'ne/supreme-court-1',
        source_key: 'ne/supreme-court-1',
        jurisdiction_key: 'state:NE',
        office_type_id: 'state-appellate-judge',
        title: 'Judge of the Nebraska Supreme Court, Supreme Court Judicial District 1',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'ne/appeals-court-2',
        source_key: 'ne/appeals-court-2',
        jurisdiction_key: 'state:NE',
        office_type_id: 'state-appellate-judge',
        title: 'Judge of the Nebraska Court of Appeals, Supreme Court Judicial District 2',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'ne/district-court-4',
        source_key: 'ne/district-court-4',
        jurisdiction_key: 'state:NE',
        office_type_id: 'trial-judge',
        title: 'Judge of the District Court, Judicial District No. 4',
        seats: 18,
        body_size: 18,
      }),
      makeOffice({
        slug: 'ne/county-court-4',
        source_key: 'ne/county-court-4',
        jurisdiction_key: 'state:NE',
        office_type_id: 'trial-judge',
        title: 'Judge of the County Court, County Judge District No. 4',
        seats: 14,
        body_size: 14,
      }),
      makeOffice({
        slug: 'ne/juvenile-douglas',
        source_key: 'ne/juvenile-douglas',
        jurisdiction_key: 'state:NE',
        office_type_id: 'trial-judge',
        title: 'Judge of the Separate Juvenile Court of Douglas County',
        seats: 6,
        body_size: 6,
      }),
    ];
    const neRefs = neOffices.map((o) =>
      makeRef({
        slug: o.slug,
        jurisdiction_key: 'state:NE',
        jurisdiction_kind: 'state',
        office_type_id: o.office_type_id,
        seats: o.seats,
        body_size: o.body_size,
        template_seats: o.seats,
      }),
    );

    const neRead: RosterRead<StoredDirectories> = {
      state: 'NE',
      source: 'directories',
      read_on: '2026-12-23',
      read_at: '2026-12-23T12:00:00.000Z',
      payload: {
        outcomes: { [NE_JUDICIAL_JUDGES.key]: 'ok' },
        rows: [
          makeRow({
            directory: NE_JUDICIAL_JUDGES.key,
            unit_name: 'Nebraska',
            unit_kind: null,
            office_title: 'Chief Justice of the Nebraska Supreme Court',
            name: 'Avery Chief',
            first: 'Avery',
            middle: null,
            last: 'Chief',
            term_end: null,
            source_url: 'https://nebraskajudicial.gov/courts/supreme-court/supreme-court-justices',
          }),
          makeRow({
            directory: NE_JUDICIAL_JUDGES.key,
            unit_name: 'Nebraska',
            unit_kind: null,
            office_title: 'Judge of the Nebraska Supreme Court, District 1',
            name: 'Casey Justice',
            first: 'Casey',
            middle: null,
            last: 'Justice',
            term_end: null,
            source_url: 'https://nebraskajudicial.gov/courts/supreme-court/supreme-court-justices',
          }),
          makeRow({
            directory: NE_JUDICIAL_JUDGES.key,
            unit_name: 'Nebraska',
            unit_kind: null,
            office_title:
              'Judge of the Nebraska Court of Appeals, Supreme Court Judicial District 2',
            name: 'Jordan Appeals',
            first: 'Jordan',
            middle: null,
            last: 'Appeals',
            term_end: null,
            source_url: 'https://nebraskajudicial.gov/courts/court-appeals/court-appeals-judges',
          }),
          makeRow({
            directory: NE_JUDICIAL_JUDGES.key,
            unit_name: 'Nebraska',
            unit_kind: null,
            office_title: 'Judge of the District Court, Judicial District No. 4',
            name: 'Morgan District',
            first: 'Morgan',
            middle: null,
            last: 'District',
            term_end: null,
            source_url: 'https://nebraskajudicial.gov/directories/district-court-judges',
          }),
          makeRow({
            directory: NE_JUDICIAL_JUDGES.key,
            unit_name: 'Nebraska',
            unit_kind: null,
            office_title: 'Judge of the County Court, County Judge District No. 4',
            name: 'Riley County',
            first: 'Riley',
            middle: null,
            last: 'County',
            term_end: null,
            source_url: 'https://nebraskajudicial.gov/directories/county-court-judges',
          }),
          makeRow({
            directory: NE_JUDICIAL_JUDGES.key,
            unit_name: 'Nebraska',
            unit_kind: null,
            office_title: 'Judge of the Separate Juvenile Court of Douglas County',
            name: 'Taylor Juvenile',
            first: 'Taylor',
            middle: null,
            last: 'Juvenile',
            term_end: null,
            source_url: 'https://nebraskajudicial.gov/directories/separate-juvenile-court-judges',
          }),
        ],
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read: neRead,
      now: new Date('2026-12-23T18:00:00.000Z'),
      refs: neRefs,
      records: new Map(neOffices.map((o) => [o.slug, o])),
      units: [],
      blocked: new Set(),
    });
    expect(placed.map((h) => [h.officeKey, h.name])).toEqual([
      ['ne/chief-justice', 'Avery Chief'],
      ['ne/supreme-court-1', 'Casey Justice'],
      ['ne/appeals-court-2', 'Jordan Appeals'],
      ['ne/district-court-4', 'Morgan District'],
      ['ne/county-court-4', 'Riley County'],
      ['ne/juvenile-douglas', 'Taylor Juvenile'],
    ]);
  });

  it('places independent-city judicial rows such as Baltimore City circuit judges', () => {
    const baltOffice = makeOffice({
      slug: 'md/baltimore-city/circuit-court-judge',
      source_key: 'md/baltimore-city/circuit-court-judge',
      jurisdiction_key: 'census:240001',
      office_type_id: 'trial-judge',
      title: 'Judge of the Circuit Court for Baltimore City',
      seats: 35,
      body_size: 35,
    });
    const baltRef = makeRef({
      slug: baltOffice.slug,
      jurisdiction_key: 'census:240001',
      jurisdiction_kind: 'city',
      office_type_id: 'trial-judge',
      seats: 35,
      body_size: 35,
      template_seats: 35,
    });
    const units: BJurisdiction[] = [
      {
        source_key: 'census:240001',
        state: 'MD',
        kind: 'city',
        name: 'Baltimore city',
        census_active: true,
      } as BJurisdiction,
    ];
    const read: RosterRead<StoredDirectories> = {
      state: 'MD',
      source: 'directories',
      read_on: '2026-12-23',
      read_at: '2026-12-23T12:00:00.000Z',
      payload: {
        outcomes: { [MD_MSA_CIRCUIT_JUDGES.key]: 'ok' },
        rows: [
          makeRow({
            directory: MD_MSA_CIRCUIT_JUDGES.key,
            unit_name: 'Baltimore city',
            unit_kind: 'city',
            office_title: 'Judge of the Circuit Court for Baltimore City',
            name: 'Morgan Avery',
            first: 'Morgan',
            middle: null,
            last: 'Avery',
          }),
        ],
      },
    };
    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-23T18:00:00.000Z'),
      refs: [baltRef],
      records: new Map([[baltOffice.slug, baltOffice]]),
      units,
      blocked: new Set(),
    });
    expect(placed).toHaveLength(1);
    expect(placed[0]?.officeKey).toBe('md/baltimore-city/circuit-court-judge');
    expect(placed[0]?.name).toBe('Morgan Avery');
  });

  it('places Illinois SBE canvass-joined judicial rows without excluding il-sbe-officials from non-judicial routing and skips 2026-ended terms', () => {
    expect(hasStateJudgeBatch2('IL')).toBe(true);
    // Mixed-book directory stays false here so party and county rows remain in s09-local routing.
    expect(isStateJudgeBatch2Directory(IL_SBE_OFFICIALS.key)).toBe(false);

    const cookOffice = makeOffice({
      slug: 'il/cook-circuit-judge',
      source_key: 'il/cook-circuit-judge',
      jurisdiction_key: 'state:IL',
      office_type_id: 'trial-judge',
      title: 'Judge of the Circuit Court of Cook County',
      seats: 94,
      body_size: 94,
      partisan: true,
    });
    const monroeOffice = makeOffice({
      slug: 'il/monroe-county/circuit-24-resident-judge',
      source_key: 'il/monroe-county/circuit-24-resident-judge',
      jurisdiction_key: 'census:171330',
      office_type_id: 'trial-judge',
      title: 'Monroe County Resident Circuit Judge, Twenty-fourth Circuit',
      seats: 1,
      body_size: 1,
      partisan: true,
    });
    const refs = [
      makeRef({
        slug: cookOffice.slug,
        jurisdiction_key: 'state:IL',
        jurisdiction_kind: 'state',
        office_type_id: 'trial-judge',
        seats: 94,
        body_size: 94,
        template_seats: 94,
      }),
      makeRef({
        slug: monroeOffice.slug,
        jurisdiction_key: 'census:171330',
        jurisdiction_kind: 'county',
        office_type_id: 'trial-judge',
        seats: 1,
        body_size: 1,
        template_seats: 1,
      }),
    ];
    const units: BJurisdiction[] = [
      {
        source_key: 'census:171330',
        state: 'IL',
        kind: 'county',
        name: 'Monroe County',
        census_active: true,
      } as BJurisdiction,
    ];

    const read: RosterRead<StoredDirectories> = {
      state: 'IL',
      source: 'directories',
      read_on: '2026-12-26',
      read_at: '2026-12-26T12:00:00.000Z',
      payload: {
        outcomes: { [IL_SBE_OFFICIALS.key]: 'ok' },
        rows: [
          makeRow({
            directory: IL_SBE_OFFICIALS.key,
            unit_name: 'Illinois',
            unit_kind: null,
            office_title: 'Judge of the Circuit Court of Cook County',
            name: 'Steven Q. McKenzie',
            first: 'Steven',
            middle: 'Q.',
            last: 'McKenzie',
            roster_party: 'Democratic',
            term_start: '2026-12-07',
            term_end: '2032-12-06',
            source_url: IL_SBE_JUDICIAL_PDF_URL,
            quote: 'Judge of the Circuit Court of Cook County | Steven Q. McKenzie',
            read_on: '2026-12-26',
          }),
          // Ended 2026 term must never be placed even if present in cached rows.
          makeRow({
            directory: IL_SBE_OFFICIALS.key,
            unit_name: 'Illinois',
            unit_kind: null,
            office_title: 'Judge of the Circuit Court of Cook County',
            name: 'Daniel J. Kubasiak',
            first: 'Daniel',
            middle: 'J.',
            last: 'Kubasiak',
            term_start: null,
            term_end: '2026-12-07',
            source_url: IL_SBE_JUDICIAL_PDF_URL,
            quote: 'Judge of the Circuit Court of Cook County | Daniel J. Kubasiak',
            read_on: '2026-12-26',
          }),
          // Legacy year-only 2026 term must also be rejected.
          makeRow({
            directory: IL_SBE_OFFICIALS.key,
            unit_name: 'Illinois',
            unit_kind: null,
            office_title: 'Judge of the Circuit Court of Cook County',
            name: 'Expired Legacy Judge',
            first: 'Expired',
            middle: 'Legacy',
            last: 'Judge',
            term_start: null,
            term_end: '2026',
            source_url: IL_SBE_JUDICIAL_PDF_URL,
            quote: 'Judge of the Circuit Court of Cook County | Expired Legacy Judge',
            read_on: '2026-12-26',
          }),
          makeRow({
            directory: IL_SBE_OFFICIALS.key,
            unit_name: 'Monroe County',
            unit_kind: 'county',
            office_title: 'Monroe County Resident Circuit Judge, Twenty-fourth Circuit',
            name: 'Chris Hitzemann',
            first: 'Chris',
            middle: null,
            last: 'Hitzemann',
            term_start: '2026-12-07',
            term_end: '2032-12-06',
            source_url: IL_SBE_JUDICIAL_PDF_URL,
            quote: 'Monroe County Resident Circuit Judge, Twenty-fourth Circuit | Chris Hitzemann',
            read_on: '2026-12-26',
          }),
          // Non-judicial county row in the same mixed directory is ignored cleanly.
          makeRow({
            directory: IL_SBE_OFFICIALS.key,
            unit_name: 'Monroe County',
            unit_kind: 'county',
            office_title: 'County Clerk',
            name: 'Jordan Clerk',
            first: 'Jordan',
            middle: null,
            last: 'Clerk',
            term_start: null,
            term_end: null,
            source_url: IL_SBE_JUDICIAL_PDF_URL,
            quote: 'Monroe County | County Clerk | Jordan Clerk',
            read_on: '2026-12-26',
          }),
        ],
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-26T18:00:00.000Z'),
      refs,
      records: new Map([
        [cookOffice.slug, cookOffice],
        [monroeOffice.slug, monroeOffice],
      ]),
      units,
      blocked: new Set(),
    });

    expect(placed.map((h) => [h.officeKey, h.name, h.since, h.termEnd, h.rosterParty])).toEqual([
      ['il/cook-circuit-judge', 'Steven Q. McKenzie', '2026-12-07', '2032-12-06', 'Democratic'],
      [
        'il/monroe-county/circuit-24-resident-judge',
        'Chris Hitzemann',
        '2026-12-07',
        '2032-12-06',
        undefined,
      ],
    ]);
  });

  it('places Indiana Elkhart, Clinton, Jay, St. Joseph, and Lake Superior division judges without city/town bleed or vacant-bench contamination', () => {
    const page = `Elkhart County
Superior Court #6
Hon. David Bonfiglio, Judge
Elkhart City Court
Hon. Charles H. Grodnik, Judge
Clinton County
Superior Court
Hon. Justin Hunter, Judge
Frankfort City Court
Hon. Matthew K. Beardsley, Judge
Jay County
Superior Court
Hon. Gail M. Dues, Judge
Portland City Court
Hon. Donald C. Gillespie, Judge
St. Joseph County
Probate Court
Hon. Loris Zappia, Judge
Superior Court (South Bend)
Hon. David Francisco, Judge
Superior Court (Mishawaka)
Hon. Jenny Pitts Manier, Judge
Walkerton Town Court
Hon. Daniel P. Chamberlin, Judge
Boone County
Superior Court #2
Zionsville Town Court
Hon. Samantha H. Spencer, Judge
Lake County
Superior Court - Civil Division 1
Hon. John M. Sedia, Judge
Superior Court - Criminal Division 3
Hon. Gina Jones
Superior Court - County Division 4
Hon. Aleksandra Dimitrijevic, Judge
Superior Court - Juvenile Division
Hon. Thomas P. Stefaniak, Jr.
Crown Point City Court
Hon. Kent A. Jeffirs, Judge`;

    const parsed = parseInCourtsPages([page], {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();

    const inOffices: BOffice[] = [
      makeOffice({
        slug: 'in/elkhart-superior-court-6',
        source_key: 'in/elkhart-superior-court-6',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Elkhart Superior Court No. 6',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/clinton-superior-court',
        source_key: 'in/clinton-superior-court',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Clinton Superior Court',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/jay-superior-court',
        source_key: 'in/jay-superior-court',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Jay Superior Court',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/st-joseph-probate-court',
        source_key: 'in/st-joseph-probate-court',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, St. Joseph Probate Court',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/st-joseph-superior-court',
        source_key: 'in/st-joseph-superior-court',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, St. Joseph Superior Court',
        seats: 8,
        body_size: 8,
      }),
      makeOffice({
        slug: 'in/boone-superior-court-2',
        source_key: 'in/boone-superior-court-2',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Boone Superior Court No. 2',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/lake-superior-court-civil-1',
        source_key: 'in/lake-superior-court-civil-1',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Lake Superior Court, Civil Division 1',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/lake-superior-court-criminal-3',
        source_key: 'in/lake-superior-court-criminal-3',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Lake Superior Court, Criminal Division 3',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/lake-superior-court-county-4',
        source_key: 'in/lake-superior-court-county-4',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Lake Superior Court, County Division 4',
        seats: 1,
        body_size: 1,
      }),
      makeOffice({
        slug: 'in/lake-superior-court-juvenile',
        source_key: 'in/lake-superior-court-juvenile',
        jurisdiction_key: 'state:IN',
        office_type_id: 'trial-judge',
        title: 'Judge, Lake Superior Court, Juvenile Division',
        seats: 1,
        body_size: 1,
      }),
    ];
    const inRefs = inOffices.map((o) =>
      makeRef({
        slug: o.slug,
        jurisdiction_key: 'state:IN',
        jurisdiction_kind: 'state',
        office_type_id: 'trial-judge',
        seats: o.seats,
        body_size: o.body_size,
        template_seats: o.seats,
      }),
    );

    const rows: DirectoryHolder[] = (parsed?.rows ?? []).map((r) =>
      makeRow({
        directory: IN_COURTS_JUDGES.key,
        unit_name: 'Indiana',
        unit_kind: null,
        office_title: r.officeTitle,
        seat: null,
        name: r.holder?.full ?? null,
        first: r.holder?.first ?? null,
        middle: r.holder?.middle ?? null,
        last: r.holder?.last ?? null,
        suffix: r.holder?.suffix ?? null,
        role: r.role,
        term_start: null,
        term_end: null,
        source_url: r.sourceUrl,
        quote: r.quote,
        read_on: r.readOn,
      }),
    );

    const read: RosterRead<StoredDirectories> = {
      state: 'IN',
      source: 'directories',
      read_on: '2026-12-26',
      read_at: '2026-12-26T12:00:00.000Z',
      payload: {
        outcomes: { [IN_COURTS_JUDGES.key]: 'ok' },
        rows,
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-26T18:00:00.000Z'),
      refs: inRefs,
      records: new Map(inOffices.map((o) => [o.slug, o])),
      units: [],
      blocked: new Set(),
    });

    expect(
      placed
        .map((h) => [h.officeKey, h.name])
        .sort(
          (a, b) =>
            (a[0] ?? '').localeCompare(b[0] ?? '') || (a[1] ?? '').localeCompare(b[1] ?? ''),
        ),
    ).toEqual([
      ['in/clinton-superior-court', 'Justin Hunter'],
      ['in/elkhart-superior-court-6', 'David Bonfiglio'],
      ['in/jay-superior-court', 'Gail M. Dues'],
      ['in/lake-superior-court-civil-1', 'John M. Sedia'],
      ['in/lake-superior-court-county-4', 'Aleksandra Dimitrijevic'],
      ['in/lake-superior-court-criminal-3', 'Gina Jones'],
      ['in/lake-superior-court-juvenile', 'Thomas P. Stefaniak, Jr.'],
      ['in/st-joseph-probate-court', 'Loris Zappia'],
      ['in/st-joseph-superior-court', 'David Francisco'],
      ['in/st-joseph-superior-court', 'Jenny Pitts Manier'],
    ]);
    expect(placed.some((h) => h.officeKey === 'in/boone-superior-court-2')).toBe(false);
  });

  it('falls through from an overfilled Cook Circuit directory to il-sbe-officials and places all four 24th Circuit resident judges', () => {
    const cookOffice = makeOffice({
      slug: 'il/cook-circuit-judge',
      source_key: 'il/cook-circuit-judge',
      jurisdiction_key: 'state:IL',
      office_type_id: 'trial-judge',
      title: 'Judge of the Circuit Court of Cook County',
      seats: 2,
      body_size: 2,
      partisan: true,
    });
    const circuit24Counties = [
      {
        key: 'census:171330',
        slug: 'monroe-county',
        name: 'Monroe County',
        holder: ['Chris', 'Hitzemann'],
        termStart: '2026-12-07',
        termEnd: '2032-12-06',
      },
      {
        key: 'census:171450',
        slug: 'perry-county',
        name: 'Perry County',
        holder: ['James', 'Campanella'],
        termStart: '2026-12-07',
        termEnd: '2032-12-06',
      },
      {
        key: 'census:171570',
        slug: 'randolph-county',
        name: 'Randolph County',
        holder: ['Jeremy', 'Walker'],
        termStart: null,
        termEnd: '2028-12-04',
      },
      {
        key: 'census:171890',
        slug: 'washington-county',
        name: 'Washington County',
        holder: ['Daniel', 'Emge'],
        termStart: null,
        termEnd: '2030-12-02',
      },
    ] as const;

    const offices: BOffice[] = [
      cookOffice,
      ...circuit24Counties.map((c) =>
        makeOffice({
          slug: `il/${c.slug}/circuit-24-resident-judge`,
          source_key: `il/${c.slug}/circuit-24-resident-judge`,
          jurisdiction_key: c.key,
          office_type_id: 'trial-judge',
          title: `${c.name} Resident Circuit Judge, Twenty-fourth Circuit`,
          seats: 1,
          body_size: 1,
          partisan: true,
        }),
      ),
    ];
    const refs: OfficeRefRow[] = [
      makeRef({
        slug: cookOffice.slug,
        jurisdiction_key: 'state:IL',
        jurisdiction_kind: 'state',
        office_type_id: 'trial-judge',
        seats: 2,
        body_size: 2,
        template_seats: 2,
      }),
      ...circuit24Counties.map((c) =>
        makeRef({
          slug: `il/${c.slug}/circuit-24-resident-judge`,
          jurisdiction_key: c.key,
          jurisdiction_kind: 'county',
          office_type_id: 'trial-judge',
          seats: 1,
          body_size: 1,
          template_seats: 1,
        }),
      ),
    ];
    const units: BJurisdiction[] = circuit24Counties.map(
      (c) =>
        ({
          source_key: c.key,
          state: 'IL',
          kind: 'county',
          name: c.name,
          census_active: true,
        }) as BJurisdiction,
    );

    const read: RosterRead<StoredDirectories> = {
      state: 'IL',
      source: 'directories',
      read_on: '2026-12-27',
      read_at: '2026-12-27T12:00:00.000Z',
      payload: {
        outcomes: {
          [IL_COOK_CIRCUIT_JUDGES.key]: 'ok',
          [IL_SBE_OFFICIALS.key]: 'ok',
        },
        rows: [
          // Overfilled Cook directory (3 > 2 seats) is skipped without locking out il-sbe-officials.
          ...(['Alpha', 'Beta', 'Gamma'] as const).map((last) =>
            makeRow({
              directory: IL_COOK_CIRCUIT_JUDGES.key,
              unit_name: 'Illinois',
              unit_kind: null,
              office_title: 'Judge of the Circuit Court of Cook County',
              name: `Cook ${last}`,
              first: 'Cook',
              middle: null,
              last,
              term_start: null,
              term_end: null,
            }),
          ),
          makeRow({
            directory: IL_SBE_OFFICIALS.key,
            unit_name: 'Illinois',
            unit_kind: null,
            office_title: 'Judge of the Circuit Court of Cook County',
            name: 'Steven Q. McKenzie',
            first: 'Steven',
            middle: 'Q.',
            last: 'McKenzie',
            roster_party: 'Democratic',
            term_start: '2026-12-07',
            term_end: '2032-12-06',
            source_url: IL_SBE_JUDICIAL_PDF_URL,
            quote: 'Judge of the Circuit Court of Cook County | Steven Q. McKenzie',
            read_on: '2026-12-27',
          }),
          makeRow({
            directory: IL_SBE_OFFICIALS.key,
            unit_name: 'Illinois',
            unit_kind: null,
            office_title: 'Judge of the Circuit Court of Cook County',
            name: 'Pablo F. de Castro',
            first: 'Pablo',
            middle: 'F.',
            last: 'de Castro',
            term_start: null,
            term_end: '2030-12-02',
            source_url: IL_SBE_JUDICIAL_PDF_URL,
            quote: 'Judge of the Circuit Court of Cook County | Pablo F. de Castro',
            read_on: '2026-12-27',
          }),
          ...circuit24Counties.map((c) =>
            makeRow({
              directory: IL_SBE_OFFICIALS.key,
              unit_name: c.name,
              unit_kind: 'county',
              office_title: `${c.name} Resident Circuit Judge, Twenty-fourth Circuit`,
              name: `${c.holder[0]} ${c.holder[1]}`,
              first: c.holder[0],
              middle: null,
              last: c.holder[1],
              term_start: c.termStart,
              term_end: c.termEnd,
              source_url: IL_SBE_JUDICIAL_PDF_URL,
              quote: `${c.name} Resident Circuit Judge, Twenty-fourth Circuit | ${c.holder[0]} ${c.holder[1]}`,
              read_on: '2026-12-27',
            }),
          ),
        ],
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-27T18:00:00.000Z'),
      refs,
      records: new Map(offices.map((o) => [o.slug, o])),
      units,
      blocked: new Set(),
    });

    expect(placed.map((h) => [h.officeKey, h.directory, h.name, h.since, h.termEnd])).toEqual([
      [
        'il/cook-circuit-judge',
        IL_SBE_OFFICIALS.key,
        'Steven Q. McKenzie',
        '2026-12-07',
        '2032-12-06',
      ],
      ['il/cook-circuit-judge', IL_SBE_OFFICIALS.key, 'Pablo F. de Castro', null, '2030-12-02'],
      [
        'il/monroe-county/circuit-24-resident-judge',
        IL_SBE_OFFICIALS.key,
        'Chris Hitzemann',
        '2026-12-07',
        '2032-12-06',
      ],
      [
        'il/perry-county/circuit-24-resident-judge',
        IL_SBE_OFFICIALS.key,
        'James Campanella',
        '2026-12-07',
        '2032-12-06',
      ],
      [
        'il/randolph-county/circuit-24-resident-judge',
        IL_SBE_OFFICIALS.key,
        'Jeremy Walker',
        null,
        '2028-12-04',
      ],
      [
        'il/washington-county/circuit-24-resident-judge',
        IL_SBE_OFFICIALS.key,
        'Daniel Emge',
        null,
        '2030-12-02',
      ],
    ]);
  });

  it('seats Georgia Superior Court judges from ga-superior-judges with unit_kind null onto statewide circuit offices', () => {
    expect(isStateJudgeBatch2Directory(GA_SUPERIOR_JUDGES.key)).toBe(true);

    const alcovy = makeOffice({
      slug: 'ga/superior-court-judge-alcovy',
      source_key: 'ga/superior-court-judge-alcovy',
      jurisdiction_key: 'state:GA',
      office_type_id: 'trial-judge',
      title: 'Judge of the Superior Court, Alcovy Judicial Circuit',
      seats: 5,
      body_size: 5,
      partisan: false,
    });
    const dekalb = makeOffice({
      slug: 'ga/superior-court-judge-dekalb',
      source_key: 'ga/superior-court-judge-dekalb',
      jurisdiction_key: 'state:GA',
      office_type_id: 'trial-judge',
      title: 'Judge of the Superior Court, DeKalb Judicial Circuit',
      seats: 10,
      body_size: 10,
      partisan: false,
    });

    const gaOffices = [alcovy, dekalb];
    const gaRefs = gaOffices.map((o) =>
      makeRef({
        slug: o.slug,
        jurisdiction_key: 'state:GA',
        jurisdiction_kind: 'state',
        office_type_id: 'trial-judge',
        seats: o.seats,
        body_size: o.body_size,
        template_seats: o.seats,
      }),
    );

    const read: RosterRead<StoredDirectories> = {
      state: 'GA',
      source: 'directories',
      read_on: '2026-12-27',
      read_at: '2026-12-27T12:00:00.000Z',
      payload: {
        outcomes: { [GA_SUPERIOR_JUDGES.key]: 'ok' },
        rows: [
          makeRow({
            directory: GA_SUPERIOR_JUDGES.key,
            unit_name: 'Georgia',
            unit_kind: null,
            office_title: 'Judge of the Superior Court, Alcovy Judicial Circuit',
            seat: 'Seat A',
            name: 'Avery Mercer',
            first: 'Avery',
            last: 'Mercer',
            term_start: '2025-01-01',
            term_end: '2028-12-31',
            source_url: 'https://example.gov/ga/2024-may-results',
            quote: 'May 2024 Nonpartisan General … Alcovy Judicial Circuit … Avery Mercer',
            read_on: '2026-12-27',
          }),
          makeRow({
            directory: GA_SUPERIOR_JUDGES.key,
            unit_name: 'Georgia',
            unit_kind: null,
            office_title: 'Judge of the Superior Court, DeKalb Judicial Circuit',
            seat: 'Seat B',
            name: 'Jordan Brooks',
            first: 'Jordan',
            last: 'Brooks',
            term_start: '2027-01-01',
            term_end: '2030-12-31',
            source_url: 'https://example.gov/ga/2026-may-results',
            quote: 'May 2026 Nonpartisan General … DeKalb Judicial Circuit … Jordan Brooks',
            read_on: '2026-12-27',
          }),
        ],
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-27T18:00:00.000Z'),
      refs: gaRefs,
      records: new Map(gaOffices.map((o) => [o.slug, o])),
      units: [],
      blocked: new Set(),
    });

    expect(
      placed.map((h) => [h.officeKey, h.directory, h.name, h.seatLabel, h.since, h.termEnd]),
    ).toEqual([
      [
        'ga/superior-court-judge-alcovy',
        GA_SUPERIOR_JUDGES.key,
        'Avery Mercer',
        'Seat A',
        '2025-01-01',
        '2028-12-31',
      ],
      [
        'ga/superior-court-judge-dekalb',
        GA_SUPERIOR_JUDGES.key,
        'Jordan Brooks',
        'Seat B',
        '2027-01-01',
        '2030-12-31',
      ],
    ]);
  });

  it('places Wisconsin municipal judges across cities, disambiguated towns, Milwaukee branches, and joint courts', () => {
    const wiUnits = [
      {
        source_key: 'census:177091',
        state: 'WI',
        kind: 'city',
        name: 'Allouez village',
        census_active: true,
        population: 14156,
        website: null,
        timezone: 'America/Chicago',
        field_meta: {},
      },
      {
        source_key: 'census:136562',
        state: 'WI',
        kind: 'city',
        name: 'Milwaukee city',
        census_active: true,
        population: 577222,
        website: null,
        timezone: 'America/Chicago',
        field_meta: {},
      },
      {
        source_key: 'census:209863',
        state: 'WI',
        kind: 'township',
        name: 'Dunn town',
        census_active: true,
        population: 4862,
        website: null,
        timezone: 'America/Chicago',
        field_meta: {},
      },
      {
        source_key: 'census:999001',
        state: 'WI',
        kind: 'township',
        name: 'Dunn town',
        census_active: true,
        population: 1400,
        website: null,
        timezone: 'America/Chicago',
        field_meta: {},
      },
      {
        source_key: 'census:177059',
        state: 'WI',
        kind: 'county',
        name: 'Dane County',
        census_active: true,
        population: 561504,
        website: null,
        timezone: 'America/Chicago',
        field_meta: {},
      },
      {
        source_key: 'census:177063',
        state: 'WI',
        kind: 'county',
        name: 'Dunn County',
        census_active: true,
        population: 45440,
        website: null,
        timezone: 'America/Chicago',
        field_meta: {},
      },
    ] as unknown as BJurisdiction[];

    const wiRefs: OfficeRefRow[] = [
      makeRef({
        slug: 'wi-dane-county-clerk',
        office_type_id: 'county-clerk',
        jurisdiction_key: 'census:177059',
        jurisdiction_kind: 'county',
        county_geoid: '55025',
        seats: 1,
        body_size: null,
      }),
      makeRef({
        slug: 'wi-dunn-county-clerk',
        office_type_id: 'county-clerk',
        jurisdiction_key: 'census:177063',
        jurisdiction_kind: 'county',
        county_geoid: '55033',
        seats: 1,
        body_size: null,
      }),
      makeRef({
        slug: 'wi-allouez-village-municipal-judge',
        office_type_id: 'trial-judge',
        jurisdiction_key: 'census:177091',
        jurisdiction_kind: 'city',
        seats: 1,
        body_size: 1,
      }),
      makeRef({
        slug: 'wi-milwaukee-city-municipal-judge-branch-1',
        office_type_id: 'trial-judge',
        jurisdiction_key: 'census:136562',
        jurisdiction_kind: 'city',
        seats: 1,
        body_size: 1,
      }),
      makeRef({
        slug: 'wi-dunn-town-dane-municipal-judge',
        office_type_id: 'trial-judge',
        jurisdiction_key: 'census:209863',
        jurisdiction_kind: 'township',
        county_geoid: '55025',
        seats: 1,
        body_size: 1,
      }),
      makeRef({
        slug: 'wi-dunn-town-dunn-municipal-judge',
        office_type_id: 'trial-judge',
        jurisdiction_key: 'census:999001',
        jurisdiction_kind: 'township',
        county_geoid: '55033',
        seats: 1,
        body_size: 1,
      }),
      makeRef({
        slug: 'wi-evansville-union-joint-municipal-judge',
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:WI',
        jurisdiction_kind: 'state',
        seats: 1,
        body_size: 1,
      }),
    ];

    const wiOffices = new Map<string, BOffice>([
      [
        'wi-allouez-village-municipal-judge',
        makeOffice({
          slug: 'wi-allouez-village-municipal-judge',
          source_key: 'wi-allouez-village-municipal-judge',
          title: 'Allouez village Municipal Judge',
          office_type_id: 'trial-judge',
          jurisdiction_key: 'census:177091',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        'wi-milwaukee-city-municipal-judge-branch-1',
        makeOffice({
          slug: 'wi-milwaukee-city-municipal-judge-branch-1',
          source_key: 'wi-milwaukee-city-municipal-judge-branch-1',
          title: 'Milwaukee city Municipal Judge, Branch 1',
          office_type_id: 'trial-judge',
          jurisdiction_key: 'census:136562',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        'wi-dunn-town-dane-municipal-judge',
        makeOffice({
          slug: 'wi-dunn-town-dane-municipal-judge',
          source_key: 'wi-dunn-town-dane-municipal-judge',
          title: 'Dunn town Municipal Judge',
          office_type_id: 'trial-judge',
          jurisdiction_key: 'census:209863',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        'wi-dunn-town-dunn-municipal-judge',
        makeOffice({
          slug: 'wi-dunn-town-dunn-municipal-judge',
          source_key: 'wi-dunn-town-dunn-municipal-judge',
          title: 'Dunn town Municipal Judge',
          office_type_id: 'trial-judge',
          jurisdiction_key: 'census:999001',
          seats: 1,
          body_size: 1,
        }),
      ],
      [
        'wi-evansville-union-joint-municipal-judge',
        makeOffice({
          slug: 'wi-evansville-union-joint-municipal-judge',
          source_key: 'wi-evansville-union-joint-municipal-judge',
          title: 'Municipal Judge, Evansville and Union Joint Municipal Court',
          office_type_id: 'trial-judge',
          jurisdiction_key: 'state:WI',
          seats: 1,
          body_size: 1,
        }),
      ],
    ]);

    const read: RosterRead<StoredDirectories> = {
      state: 'WI',
      source: 'directories',
      read_on: '2026-12-27',
      read_at: '2026-12-27T03:17:00.000Z',
      payload: {
        outcomes: { 'wi-ethics-municipal-judges': 'ok' },
        rows: [
          makeRow({
            directory: 'wi-ethics-municipal-judges',
            unit_name: 'Allouez village',
            unit_kind: 'city',
            office_title: 'Allouez village Municipal Judge',
            seat: null,
            name: 'Morgan A. Alder',
            first: 'Morgan',
            middle: 'A.',
            last: 'Alder',
            role: null,
            term_end: null,
            source_url:
              'https://ethics.wi.gov/Documents/Municipal%20Judge%20SEI%20Filing%20Status.xlsx',
            quote: 'Allouez village Municipal Judge | Morgan A. Alder | Incumbent (I)',
            read_on: '2026-12-27',
          }),
          makeRow({
            directory: 'wi-ethics-municipal-judges',
            unit_name: 'Milwaukee city',
            unit_kind: 'city',
            office_title: 'Milwaukee city Municipal Judge, Branch 1',
            seat: 'Branch 1',
            name: 'Jordan Birch',
            first: 'Jordan',
            middle: null,
            last: 'Birch',
            role: null,
            term_end: null,
            source_url:
              'https://ethics.wi.gov/Documents/Municipal%20Judge%20SEI%20Filing%20Status.xlsx',
            quote: 'Milwaukee city Municipal Judge, Branch 1 | Jordan Birch | Incumbent (I)',
            read_on: '2026-12-27',
          }),
          makeRow({
            directory: 'wi-ethics-municipal-judges',
            unit_name: 'Dunn town',
            unit_kind: 'township',
            unit_county: 'Dane County',
            office_title: 'Dunn town Municipal Judge',
            seat: null,
            name: 'Casey M. Delta',
            first: 'Casey',
            middle: 'M.',
            last: 'Delta',
            role: null,
            term_end: null,
            source_url:
              'https://ethics.wi.gov/Documents/Municipal%20Judge%20SEI%20Filing%20Status.xlsx',
            quote: 'Dunn town Municipal Judge | Casey M. Delta | Incumbent (I)',
            read_on: '2026-12-27',
          }),
          makeRow({
            directory: 'wi-ethics-municipal-judges',
            unit_name: 'Wisconsin',
            unit_kind: null,
            office_title: 'Municipal Judge, Evansville and Union Joint Municipal Court',
            seat: null,
            name: 'Riley K. Elm',
            first: 'Riley',
            middle: 'K.',
            last: 'Elm',
            role: null,
            term_end: null,
            source_url:
              'https://ethics.wi.gov/Documents/Municipal%20Judge%20SEI%20Filing%20Status.xlsx',
            quote:
              'Municipal Judge, Evansville and Union Joint Municipal Court | Riley K. Elm | Incumbent (I)',
            read_on: '2026-12-27',
          }),
        ],
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-27T12:00:00.000Z'),
      refs: wiRefs,
      records: wiOffices,
      units: wiUnits,
      blocked: new Set(),
    });

    expect(
      placed
        .map((h) => [h.officeKey, h.name])
        .sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? '')),
    ).toEqual([
      ['wi-allouez-village-municipal-judge', 'Morgan A. Alder'],
      ['wi-dunn-town-dane-municipal-judge', 'Casey M. Delta'],
      ['wi-evansville-union-joint-municipal-judge', 'Riley K. Elm'],
      ['wi-milwaukee-city-municipal-judge-branch-1', 'Jordan Birch'],
    ]);
  });

  it('places all 322 of 322 Minnesota judges using the verified seat counts in data/templates/mn/courts.yaml with seat numbers and term ends', () => {
    const raw = parseYaml(readFileSync(join(dataDir(), 'templates/mn/courts.yaml'), 'utf8')) as {
      statewide: readonly {
        key: string;
        office_type: string;
        title: string;
        seats: { count: { value: number } };
      }[];
    };

    const byKey = new Map(raw.statewide.map((e) => [e.key, e]));
    expect(byKey.get('district-court-judge-2')?.seats.count.value).toBe(29);
    expect(byKey.get('district-court-judge-3')?.seats.count.value).toBe(24);
    expect(byKey.get('district-court-judge-4')?.seats.count.value).toBe(63);
    expect(byKey.get('district-court-judge-5')?.seats.count.value).toBe(18);
    expect(byKey.get('district-court-judge-6')?.seats.count.value).toBe(16);

    const totalTemplateSeats = raw.statewide.reduce((sum, e) => sum + e.seats.count.value, 0);
    expect(totalTemplateSeats).toBe(322);

    const offices: BOffice[] = [];
    const refs: OfficeRefRow[] = [];
    const rows: DirectoryHolder[] = [];
    let judgeIdx = 0;

    for (const entry of raw.statewide) {
      const slug = `mn-${entry.key}`;
      const seats = entry.seats.count.value;
      offices.push(
        makeOffice({
          slug,
          source_key: slug,
          jurisdiction_key: 'state:MN',
          office_type_id: entry.office_type,
          title: entry.title,
          seats,
          body_size: null,
        }),
      );
      refs.push(
        makeRef({
          slug,
          jurisdiction_key: 'state:MN',
          jurisdiction_kind: 'state',
          office_type_id: entry.office_type,
          seats,
          body_size: null,
          template_seats: seats,
        }),
      );
      for (let seatNum = 1; seatNum <= seats; seatNum += 1) {
        judgeIdx += 1;
        const first = `Judge${String(judgeIdx)}`;
        const last = `Seat${String(seatNum)}`;
        rows.push(
          makeRow({
            directory: MN_CFB_OFFICIALS.key,
            unit_name: 'Minnesota',
            unit_kind: null,
            office_title: entry.title,
            seat:
              entry.key === 'chief-justice-of-the-supreme-court' ? null : `Seat ${String(seatNum)}`,
            name: `${first} ${last}`,
            first,
            last,
            term_start: '2025-01-06',
            term_end: '2031-01-06',
            source_url: MN_CFB_VIEWER_URL,
            quote: `${entry.title} | ${first} ${last}`,
            read_on: '2026-12-27',
          }),
        );
      }
    }

    expect(rows).toHaveLength(322);

    const placed = stateJudgeSeatsBatch2({
      read: {
        state: 'MN',
        source: 'directories',
        read_on: '2026-12-27',
        read_at: '2026-12-27T12:00:00.000Z',
        payload: {
          outcomes: { [MN_CFB_OFFICIALS.key]: 'ok' },
          rows,
        },
      },
      now: new Date('2026-12-27T18:00:00.000Z'),
      refs,
      records: new Map(offices.map((o) => [o.slug, o])),
      units: [],
      blocked: new Set(),
    });

    expect(placed).toHaveLength(322);
    const countsByOffice = new Map<string, number>();
    for (const h of placed) {
      countsByOffice.set(h.officeKey, (countsByOffice.get(h.officeKey) ?? 0) + 1);
    }
    expect(countsByOffice.get('mn-district-court-judge-2')).toBe(29);
    expect(countsByOffice.get('mn-district-court-judge-3')).toBe(24);
    expect(countsByOffice.get('mn-district-court-judge-4')).toBe(63);
    expect(countsByOffice.get('mn-district-court-judge-5')).toBe(18);
    expect(countsByOffice.get('mn-district-court-judge-6')).toBe(16);
    expect(placed.every((h) => h.termEnd === '2031-01-06')).toBe(true);
    expect(
      placed
        .filter((h) => h.officeKey !== 'mn-chief-justice-of-the-supreme-court')
        .every((h) => h.seatLabel?.startsWith('Seat ')),
    ).toBe(true);
  });

  it('gives Georgia Supreme Court justices a fresh check date while keeping carried Court of Appeals rows with their old date on partial refusal', () => {
    const scOffice = makeOffice({
      slug: 'ga/supreme-court-justice',
      source_key: 'ga/supreme-court-justice',
      jurisdiction_key: 'state:GA',
      office_type_id: 'state-appellate-judge',
      title: 'Justice of the Supreme Court of Georgia',
      seats: 9,
      body_size: 9,
    });
    const coaOffice = makeOffice({
      slug: 'ga/court-of-appeals-judge',
      source_key: 'ga/court-of-appeals-judge',
      jurisdiction_key: 'state:GA',
      office_type_id: 'state-appellate-judge',
      title: 'Judge of the Court of Appeals of Georgia',
      seats: 15,
      body_size: 15,
    });
    const refs = [scOffice, coaOffice].map((o) =>
      makeRef({
        slug: o.slug,
        jurisdiction_key: 'state:GA',
        jurisdiction_kind: 'state',
        office_type_id: o.office_type_id,
        seats: o.seats,
      }),
    );

    const freshJustices = Array.from({ length: 9 }, (_, i) =>
      makeRow({
        directory: GA_APPELLATE_JUDGES.key,
        unit_name: 'Georgia',
        unit_kind: null,
        office_title: 'Justice of the Supreme Court of Georgia',
        name: `Avery Justice${String.fromCharCode(65 + i)}`,
        first: 'Avery',
        last: `Justice${String.fromCharCode(65 + i)}`,
        read_on: '2026-12-28',
        source_url: 'https://www.gasupreme.gov/court-information/biographies/',
      }),
    );
    const carriedAppeals = Array.from({ length: 15 }, (_, i) =>
      makeRow({
        directory: GA_APPELLATE_JUDGES.key,
        unit_name: 'Georgia',
        unit_kind: null,
        office_title: 'Judge of the Court of Appeals of Georgia',
        name: `Morgan Judge${String.fromCharCode(65 + i)}`,
        first: 'Morgan',
        last: `Judge${String.fromCharCode(65 + i)}`,
        read_on: '2026-12-20',
        saved_at: '2026-12-20T05:00:00.000Z',
        source_url: 'https://www.gaappeals.gov/judges/',
      }),
    );

    const read: RosterRead<StoredDirectories> = {
      state: 'GA',
      source: 'directories',
      read_on: '2026-12-28',
      read_at: '2026-12-28T12:00:00.000Z',
      payload: {
        outcomes: { [GA_APPELLATE_JUDGES.key]: 'ok_partly_refused' },
        attempted_at: { [GA_APPELLATE_JUDGES.key]: '2026-12-28T12:00:00.000Z' },
        rows: [...freshJustices, ...carriedAppeals],
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2026-12-28T18:00:00.000Z'),
      refs,
      records: new Map([
        [scOffice.slug, scOffice],
        [coaOffice.slug, coaOffice],
      ]),
      units: [],
      blocked: new Set(),
    });
    const scPlaced = placed.filter((h) => h.officeKey === scOffice.slug);
    const coaPlaced = placed.filter((h) => h.officeKey === coaOffice.slug);
    expect(scPlaced).toHaveLength(9);
    expect(scPlaced.every((h) => h.carried !== true)).toBe(true);
    expect(scPlaced.every((h) => h.proof.checked_at === '2026-12-28T12:00:00.000Z')).toBe(true);
    expect(coaPlaced).toHaveLength(15);
    expect(coaPlaced.every((h) => h.carried === true)).toBe(true);
    expect(coaPlaced.every((h) => h.proof.checked_at === '2026-12-20T05:00:00.000Z')).toBe(true);
  });
});
