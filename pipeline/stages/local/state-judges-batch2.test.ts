import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { AZ_MARICOPA_JUDGES } from '../../sources/state-local-rosters/az-maricopa-judges.ts';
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
    expect(isStateJudgeBatch2Directory('unrelated-dir')).toBe(false);
    expect(hasStateJudgeBatch2('OR')).toBe(true);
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
});
