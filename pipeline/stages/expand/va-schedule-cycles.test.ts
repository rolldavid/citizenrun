import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  VA_ELECT_SCHEDULES,
  VA_SCHEDULE_KINDS,
  pdfItems,
  scheduleFacts,
  scheduleRows,
} from '../../sources/state-local-rosters/va.ts';
import type { DirectoryHolder } from '../local/state.ts';
import { officeContests } from '../shared/contests.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from './board-sizes.ts';
import { applyVaSchedulePlans, staggerGroupsFromVaSchedule } from './va-schedule-cycles.ts';

function requireDefined<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

const vaRules = requireDefined(rulesFor('VA'), 'VA rules');

function sampleOffice(overrides: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: 'va-albemarle-county-public-schools-school-board',
    slug: 'va-albemarle-county-public-schools-school-board',
    jurisdiction_key: 'census:122271',
    district_key: 'census:122271',
    office_type_id: 'school-board',
    title: 'Albemarle County Public Schools School Board',
    placeholder: false,
    seats: 7,
    body_size: 7,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: null,
    term_limit_terms: null,
    partisan: false,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
    ...overrides,
  });
}

function sampleRef(overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: 'va-albemarle-county-public-schools-school-board',
    identity: 'census:122271|school-board|census:122271',
    origin: 's04-expand',
    template_key: 'school-board',
    office_type_id: 'school-board',
    jurisdiction_key: 'census:122271',
    jurisdiction_kind: 'school_district',
    district_key: 'census:122271',
    county_geoid: '51003',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'va_november_general',
    track_set: 'va_nonpartisan',
    stagger: [],
    stagger_group: null,
    seats: 7,
    body_size: 7,
    term_years: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 100000,
    ...overrides,
  });
}

function scheduleHolder(overrides: Partial<DirectoryHolder>): DirectoryHolder {
  return {
    directory: VA_ELECT_SCHEDULES.key,
    unit_name: 'Albemarle',
    unit_county: null,
    unit_kind: 'county',
    office_title: 'School Board',
    body_name: 'School Board',
    seat: null,
    name: null,
    first: null,
    middle: null,
    last: null,
    suffix: null,
    role: null,
    term_start: null,
    term_end: null,
    term_years: 4,
    election_month: 11,
    election_years: [2027, 2031],
    seats_by_year: { '2027': 4, '2029': 3 },
    body_size: null,
    meeting_schedule: null,
    unit_site: null,
    body_page: null,
    source_url:
      'https://www.elections.virginia.gov/media/boardpapers/calendar/2027_2031CountySchoolBoard.pdf',
    quote: 'Albemarle 4 3',
    read_on: '2026-12-29',
    ...overrides,
  };
}

describe('Virginia Department of Elections schedule pass-through', () => {
  it('derives stagger groups for staggered halves, 4-class rotations, 2-year, and 3-year terms', () => {
    // Staggered 4+3 halves
    expect(
      staggerGroupsFromVaSchedule({
        rows: [
          scheduleHolder({ seat: 'Rivanna', seats_by_year: { '2027': 1, '2031': 1 } }),
          scheduleHolder({ seat: 'Scottsville', seats_by_year: { '2027': 1, '2031': 1 } }),
          scheduleHolder({ seat: 'White Hall', seats_by_year: { '2027': 1, '2031': 1 } }),
          scheduleHolder({ seat: 'At Large', seats_by_year: { '2027': 1, '2031': 1 } }),
          scheduleHolder({ seat: 'Jack Jouett', seats_by_year: { '2029': 1 } }),
          scheduleHolder({ seat: 'Rio', seats_by_year: { '2029': 1 } }),
          scheduleHolder({ seat: 'Samuel Miller', seats_by_year: { '2029': 1 } }),
        ],
        officeSeats: 7,
        officeTypeId: 'school-board',
      }),
    ).toEqual({
      termYears: 4,
      groups: [
        { group: 'A', seats: 4, every: 4, first: 2027 },
        { group: 'B', seats: 3, every: 4, first: 2029 },
      ],
    });

    // Arlington 4-class 1/1/2/1 annual rotation
    expect(
      staggerGroupsFromVaSchedule({
        rows: [
          scheduleHolder({
            unit_name: 'Arlington',
            seats_by_year: { '2026': 1, '2027': 1, '2028': 2, '2029': 1, '2030': 1 },
          }),
        ],
        officeSeats: 5,
        officeTypeId: 'school-board',
      }),
    ).toEqual({
      termYears: 4,
      groups: [
        { group: 'A', seats: 1, every: 4, first: 2026 },
        { group: 'B', seats: 1, every: 4, first: 2027 },
        { group: 'C', seats: 2, every: 4, first: 2028 },
        { group: 'D', seats: 1, every: 4, first: 2029 },
      ],
    });

    // Alexandria 3-year term (2027, 2030)
    expect(
      staggerGroupsFromVaSchedule({
        rows: [
          scheduleHolder({
            unit_name: 'Alexandria',
            unit_kind: 'city',
            term_years: 3,
            seats_by_year: { '2027': 9, '2030': 9 },
          }),
        ],
        officeSeats: 9,
        officeTypeId: 'school-board',
      }),
    ).toEqual({
      termYears: 3,
      groups: [{ group: 'A', seats: 9, every: 3, first: 2027 }],
    });

    // Fairfax City 2-year term (2028, 2030)
    expect(
      staggerGroupsFromVaSchedule({
        rows: [
          scheduleHolder({
            unit_name: 'Fairfax',
            unit_kind: 'city',
            term_years: 2,
            seats_by_year: { '2028': 5, '2030': 5 },
          }),
        ],
        officeSeats: 5,
        officeTypeId: 'school-board',
      }),
    ).toEqual({
      termYears: 2,
      groups: [{ group: 'A', seats: 5, every: 2, first: 2028 }],
    });

    // Holds when schedule total does not match board size
    expect(
      staggerGroupsFromVaSchedule({
        rows: [scheduleHolder({ seats_by_year: { '2027': 3, '2029': 2 } })],
        officeSeats: 7,
        officeTypeId: 'school-board',
      }),
    ).toBeNull();
  });

  it('passes official VA City Council PDF schedule rows into stagger groups and dated contests', async () => {
    const pdfPath = join(
      import.meta.dirname,
      '../../sources/__fixtures__/state-local-rosters/va/CityCncl26-31-November.pdf',
    );
    const pages = await pdfItems(new Uint8Array(readFileSync(pdfPath)));
    const parsed = scheduleFacts(pages);
    const kind = requireDefined(
      VA_SCHEDULE_KINDS.find((k) => k.link === 'City Council'),
      'VA City Council schedule kind',
    );
    const rawRows = scheduleRows(parsed.facts, kind, parsed.month, {
      sourceUrl:
        'https://www.elections.virginia.gov/media/boardpapers/calendar/CityCncl26-31-November.pdf',
      readOn: '2026-12-29',
    });
    const storedRows: DirectoryHolder[] = rawRows.map((row) => ({
      directory: row.directory,
      unit_name: row.unit.name,
      unit_county: row.unit.county,
      unit_kind: row.unit.kind,
      office_title: row.officeTitle,
      body_name: row.bodyName,
      seat: row.seat,
      name: null,
      first: null,
      middle: null,
      last: null,
      suffix: null,
      role: null,
      term_start: null,
      term_end: null,
      term_years: row.termYears,
      election_month: row.electionMonth,
      election_years: [...row.electionYears],
      seats_by_year: row.seatsByYear === null ? null : { ...row.seatsByYear },
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: row.sourceUrl,
      quote: row.quote,
      read_on: row.readOn,
    }));

    const units = [
      {
        source_key: 'census:136056',
        kind: 'city' as const,
        name: 'Hampton city',
        parent_key: null,
      },
      {
        source_key: 'census:194177',
        kind: 'city' as const,
        name: 'Charlottesville city',
        parent_key: null,
      },
      {
        source_key: 'census:136055',
        kind: 'city' as const,
        name: 'Fairfax city',
        parent_key: null,
      },
    ];
    const offices = [
      sampleOffice({
        source_key: 'va-hampton-city-city-council',
        slug: 'va-hampton-city-city-council',
        jurisdiction_key: 'census:136056',
        district_key: 'census:136056',
        office_type_id: 'city-council',
        title: 'Hampton City Council',
        seats: 6,
        body_size: 6,
      }),
      sampleOffice({
        source_key: 'va-charlottesville-city-city-council',
        slug: 'va-charlottesville-city-city-council',
        jurisdiction_key: 'census:194177',
        district_key: 'census:194177',
        office_type_id: 'city-council',
        title: 'Charlottesville City Council',
        seats: 5,
        body_size: 5,
        partisan: true,
      }),
      sampleOffice({
        source_key: 'va-fairfax-city-city-council',
        slug: 'va-fairfax-city-city-council',
        jurisdiction_key: 'census:136055',
        district_key: 'census:136055',
        office_type_id: 'city-council',
        title: 'Fairfax City Council',
        seats: 6,
        body_size: 6,
      }),
    ];
    const officeRefs = [
      sampleRef({
        slug: 'va-hampton-city-city-council',
        identity: 'census:136056|city-council|census:136056',
        template_key: 'city-council',
        office_type_id: 'city-council',
        jurisdiction_key: 'census:136056',
        jurisdiction_kind: 'city',
        district_key: 'census:136056',
        seats: 6,
        body_size: 6,
      }),
      sampleRef({
        slug: 'va-charlottesville-city-city-council',
        identity: 'census:194177|city-council-partisan|census:194177',
        template_key: 'city-council-partisan',
        office_type_id: 'city-council',
        jurisdiction_key: 'census:194177',
        jurisdiction_kind: 'city',
        district_key: 'census:194177',
        partisan: true,
        schedule: 'va_june_primary',
        track_set: 'va_partisan',
        seats: 5,
        body_size: 5,
      }),
      sampleRef({
        slug: 'va-fairfax-city-city-council',
        identity: 'census:136055|city-council|census:136055',
        template_key: 'city-council',
        office_type_id: 'city-council',
        jurisdiction_key: 'census:136055',
        jurisdiction_kind: 'city',
        district_key: 'census:136055',
        seats: 6,
        body_size: 6,
      }),
    ];

    const out = applyVaSchedulePlans({
      rows: storedRows,
      units,
      offices,
      officeRefs,
      checkedAt: '2026-12-29T00:00:00.000Z',
    });

    expect(out.staggered).toBe(3);
    const hamptonRef = requireDefined(
      out.officeRefs.find((r) => r.slug === 'va-hampton-city-city-council'),
      'Hampton ref',
    );
    const cvRef = requireDefined(
      out.officeRefs.find((r) => r.slug === 'va-charlottesville-city-city-council'),
      'Charlottesville ref',
    );
    const fairfaxRef = requireDefined(
      out.officeRefs.find((r) => r.slug === 'va-fairfax-city-city-council'),
      'Fairfax ref',
    );

    expect(hamptonRef.stagger).toEqual([
      { group: 'A', seats: 3, every: 4, first: 2026 },
      { group: 'B', seats: 3, every: 4, first: 2028 },
    ]);
    expect(cvRef.stagger).toEqual([
      { group: 'A', seats: 3, every: 4, first: 2027 },
      { group: 'B', seats: 2, every: 4, first: 2029 },
    ]);
    expect(fairfaxRef.term_years).toBe(2);
    expect(fairfaxRef.stagger).toEqual([{ group: 'A', seats: 6, every: 2, first: 2026 }]);

    // Verify vaRules + officeContests emits exact upcoming dates & seatsUp for each city!
    const cvContests = officeContests(cvRef, 'VA', vaRules, '2026-12-29');
    expect(
      cvContests.contests.filter((c) => c.kind === 'general').map((c) => [c.date, c.seatsUp]),
    ).toEqual([
      ['2027-11-02', 3],
      ['2029-11-06', 2],
    ]);
    const hamptonContests = officeContests(hamptonRef, 'VA', vaRules, '2026-12-29');
    expect(
      hamptonContests.contests
        .filter((c) => c.kind === 'general' && c.date > '2026-12-29')
        .map((c) => [c.date, c.seatsUp]),
    ).toEqual([['2028-11-07', 3]]);
  });

  it('loads all verified Virginia school board, city council, and county supervisor seat plans from board-size-rules', async () => {
    const file = await loadVerifiedBoardSizes();
    const va = verifiedBoardSizesForState(file, 'VA');

    // School boards: Albemarle (4+3), Alexandria (9 seats, 3-yr), Arlington (1/1/2/1),
    // Alleghany Highlands (2/2/2/1 = 7), Fairfax City (5 seats, 2-yr), and Hanover removal.
    expect(va.sizes.get('census:122271|school-board')?.groups).toEqual([
      { group: 'A', seats: 4, every: 4, first: 2027 },
      { group: 'B', seats: 3, every: 4, first: 2029 },
    ]);
    expect(va.sizes.get('census:114558|school-board')).toMatchObject({
      seats: 9,
      termYears: 3,
      groups: [{ group: 'A', seats: 9, every: 3, first: 2027 }],
    });
    expect(va.sizes.get('census:207486|school-board')).toMatchObject({
      seats: 5,
      termYears: 4,
      groups: [
        { group: 'A', seats: 1, every: 4, first: 2026 },
        { group: 'B', seats: 1, every: 4, first: 2027 },
        { group: 'C', seats: 2, every: 4, first: 2028 },
        { group: 'D', seats: 1, every: 4, first: 2029 },
      ],
    });
    expect(va.sizes.get('census:122312|school-board')).toMatchObject({
      seats: 5,
      termYears: 2,
      groups: [{ group: 'A', seats: 5, every: 2, first: 2028 }],
    });
    expect(va.removals.get('census:118991|school-board')?.reason).toBe('appointed_not_elected');
    expect(va.removals.get('census:140687|school-board')?.reason).toBe('appointed_not_elected');

    // City councils & county supervisors: King George County (3 in 2027 + 2 in 2029), Hampton (3+3)
    expect(va.sizes.get('census:194170|county-commission')?.groups).toEqual([
      { group: 'A', seats: 3, every: 4, first: 2027 },
      { group: 'B', seats: 2, every: 4, first: 2029 },
    ]);
    expect(va.sizes.get('census:136056|city-council')?.groups).toEqual([
      { group: 'A', seats: 3, every: 4, first: 2026 },
      { group: 'B', seats: 3, every: 4, first: 2028 },
    ]);

    // End-to-end replay through applyVerifiedBoardSizes + officeContests
    const applied = applyVerifiedBoardSizes({
      data: va,
      checkedAt: '2026-12-29T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'va-albemarle-county-public-schools-school-board',
          slug: 'va-albemarle-county-public-schools-school-board',
          jurisdiction_key: 'census:122271',
          district_key: 'census:122271',
          seats: 7,
          body_size: 7,
        }),
        sampleOffice({
          source_key: 'va-arlington-county-public-schools-school-board',
          slug: 'va-arlington-county-public-schools-school-board',
          jurisdiction_key: 'census:207486',
          district_key: 'census:207486',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'va-hanover-county-public-schools-school-board',
          slug: 'va-hanover-county-public-schools-school-board',
          jurisdiction_key: 'census:118991',
          district_key: 'census:118991',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'va-albemarle-county-public-schools-school-board',
          jurisdiction_key: 'census:122271',
          district_key: 'census:122271',
          seats: 7,
          body_size: 7,
        }),
        sampleRef({
          slug: 'va-arlington-county-public-schools-school-board',
          identity: 'census:207486|school-board|census:207486',
          jurisdiction_key: 'census:207486',
          district_key: 'census:207486',
          seats: 1,
          body_size: null,
        }),
        sampleRef({
          slug: 'va-hanover-county-public-schools-school-board',
          identity: 'census:118991|school-board|census:118991',
          jurisdiction_key: 'census:118991',
          district_key: 'census:118991',
          seats: 1,
          body_size: null,
        }),
      ],
      officePowers: [],
    });

    expect(applied.removedSlugs.has('va-hanover-county-public-schools-school-board')).toBe(true);
    const albemarleRef = requireDefined(
      applied.officeRefs.find((r) => r.slug === 'va-albemarle-county-public-schools-school-board'),
      'Albemarle ref',
    );
    const arlingtonRef = requireDefined(
      applied.officeRefs.find((r) => r.slug === 'va-arlington-county-public-schools-school-board'),
      'Arlington ref',
    );

    expect(
      officeContests(albemarleRef, 'VA', vaRules, '2026-12-29').contests.map((c) => [
        c.date,
        c.seatsUp,
      ]),
    ).toEqual([
      ['2027-11-02', 4],
      ['2029-11-06', 3],
    ]);
    expect(
      officeContests(arlingtonRef, 'VA', vaRules, '2026-12-29')
        .contests.filter((c) => c.date > '2026-12-29')
        .map((c) => [c.date, c.seatsUp]),
    ).toEqual([
      ['2027-11-02', 1],
      ['2028-11-07', 2],
      ['2029-11-06', 1],
    ]);
  });
});
