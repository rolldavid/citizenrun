import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  WA_PDC_SUMMARY_CONTACT_COLUMNS,
  WA_PDC_SUMMARY_SOURCE_PAGE,
  waPdcSummaryLocalCandidatesUrl,
} from '../states/wa-pdc.ts';
import {
  WA_PDC_F1_SOURCE_PAGE,
  WA_PDC_OFFICIALS,
  WA_PDC_PAGE_ROWS,
  canonicalWaSeatKey,
  extractBallotName,
  joinWaPdcPersonKeys,
  normalizeWaPdcName,
  parseWaJurisdiction,
  parseWaPdcOfficials,
  parseWaSeat,
  readWaPdcOfficials,
  waPdcFilingWindow,
  waPdcOfficialsUrl,
  waPdcRowOfficeTitle,
  waPdcTermYears,
} from './wa-pdc-officials.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const TODAY = '2026-12-21';

describe('waPdcFilingWindow & waPdcOfficialsUrl', () => {
  it('switches the active annual F-1 filing window after the April 15 deadline', () => {
    expect(waPdcFilingWindow('2026-03-10')).toEqual({
      minReceiptDate: '2025-01-01',
      minPeriodEnd: '2024-12-31',
    });
    expect(waPdcFilingWindow('2026-04-16')).toEqual({
      minReceiptDate: '2026-01-01',
      minPeriodEnd: '2025-12-31',
    });
  });

  it('requests ONLY public officeholder columns and never candidacies, financial json or contact PII', () => {
    const url = decodeURIComponent(waPdcOfficialsUrl(TODAY, 0));
    expect(url).toContain(
      '$select=id,person_id,name,receipt_date,period_start,period_end,url,offices',
    );
    expect(url).toContain("offices != '[]'");
    expect(url).toContain("receipt_date >= '2026-01-01T00:00:00.000'");
    expect(url).toContain("period_end >= '2025-12-31T00:00:00.000'");
    for (const forbidden of [
      'candidacies',
      'certification_name',
      'certification_email',
      'certification_phone',
      'history',
      ',json',
    ]) {
      expect(url, forbidden).not.toContain(forbidden);
    }
  });
});

describe('parseWaJurisdiction & parseWaSeat', () => {
  it('normalizes WA PDC cities, towns, counties, school districts and special districts', () => {
    expect(parseWaJurisdiction('CITY OF FIXTUREVILLE *', ['city', 'town'])).toEqual({
      name: 'Fixtureville',
      kind: 'city',
    });
    expect(parseWaJurisdiction('TOWN OF PINECREST', ['city', 'town'])).toEqual({
      name: 'Pinecrest',
      kind: 'town',
    });
    expect(parseWaJurisdiction('SAMPLE CO', ['county'])).toEqual({
      name: 'Sample',
      kind: 'county',
    });
    expect(parseWaJurisdiction('MAPLETON SD 403 *', ['school_district'])).toEqual({
      name: 'Mapleton SD 403',
      kind: 'school_district',
    });
    expect(parseWaJurisdiction('MAPLETON PUBLIC SCHOOLS', ['school_district'])).toEqual({
      name: 'Mapleton Public Schools',
      kind: 'school_district',
    });
    expect(parseWaJurisdiction('PORT OF CEDAR BAY', ['special_district'])).toEqual({
      name: 'Port of Cedar Bay',
      kind: 'special_district',
    });
  });

  it('extracts concise seat labels from PDC position strings and unifies equivalent seat keys', () => {
    expect(parseWaSeat('City Council Member Position 4')).toBe('Position 4');
    expect(parseWaSeat('City Council Member Position 04')).toBe('Position 4');
    expect(parseWaSeat('City Council Member Pos. 2')).toBe('Position 2');
    expect(parseWaSeat('Pos 01')).toBe('Position 1');
    expect(parseWaSeat('Commissioner District No. 2')).toBe('District 2');
    expect(parseWaSeat('Commissioner Dist. 03')).toBe('District 3');
    expect(parseWaSeat('Subdistrict 2')).toBe('District 2');
    expect(parseWaSeat('Sub-District 03')).toBe('District 3');
    expect(parseWaSeat('Commissioner 2')).toBe('Position 2');
    expect(parseWaSeat('Fire Commissioner 1')).toBe('Position 1');
    expect(parseWaSeat('School Director 4')).toBe('Position 4');
    expect(parseWaSeat('03')).toBe('Position 3');
    expect(parseWaSeat('0')).toBeNull();
    expect(parseWaSeat('Council Member Seat A')).toBe('Seat A');
    expect(parseWaSeat('Council Member At-Large')).toBe('At Large');
    expect(parseWaSeat('City Council Member At-Large Position 1')).toBe('At Large Position 1');
    expect(parseWaSeat('Commissioner Distict At-Large B')).toBe('At Large Position B');
    expect(parseWaSeat('City Council Member At-Large 2-Year')).toBe('At Large');
    expect(parseWaSeat('City Council Member District 1, Position 2')).toBe(
      'District 1, Position 2',
    );
    expect(parseWaSeat('City Council Member Ward 2, Position 1')).toBe('Ward 2, Position 1');
    expect(parseWaSeat('')).toBeNull();

    // Equivalent spellings of the same seat collapse to one canonical seat key.
    for (const variant of [
      'Position 1',
      'Pos. 1',
      'Pos 01',
      '1',
      'Seat 1',
      'Fire Commissioner 1',
      'FIRE COMMISSIONER Position 1',
    ]) {
      expect(canonicalWaSeatKey(parseWaSeat(variant)), variant).toBe('position:1');
    }
    // At-large numbered seats and compound district-position seats remain distinct.
    expect(canonicalWaSeatKey(parseWaSeat('City Council Member At-Large Position 1'))).toBe(
      'at-large:1',
    );
    expect(canonicalWaSeatKey(parseWaSeat('City Council Member District 1, Position 1'))).toBe(
      'district:1|position:1',
    );
    expect(canonicalWaSeatKey(parseWaSeat('City Council Member District 1, Position 2'))).toBe(
      'district:1|position:2',
    );
  });

  it('maps Washington county row officers to canonical county office titles', () => {
    expect(waPdcRowOfficeTitle('King', 'County Assessor')).toBe('King County Assessor');
    expect(waPdcRowOfficeTitle('King County', 'County Prosecutor')).toBe(
      'King County Prosecuting Attorney',
    );
    expect(waPdcRowOfficeTitle('Pierce', 'County Sheriff')).toBe('Pierce County Sheriff');
    expect(waPdcRowOfficeTitle('Pierce', 'Mayor')).toBeNull();
  });
});

describe('parseWaPdcOfficials', () => {
  it('emits sitting local elected officials while strictly dropping non-elected, past, historical and PII fields', () => {
    const sample = [
      // Valid sitting city council member (address/city/postcode MUST be dropped).
      {
        id: '200001',
        person_id: 'P-101',
        name: 'Morgan Example',
        receipt_date: '2026-04-10T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200001',
        },
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF FIXTUREVILLE *',
            position: 'City Council Member Position 2',
            start_date: '2024-01-01',
            end_date: '',
            appointed_until: '',
            address: '123 Private Home Rd',
            city: 'Fixtureville',
            state: 'WA',
            postcode: '98001',
          },
          // Non-elected role on the same filing: MUST be skipped.
          {
            office: 'STATE BOARD/COMMISSION MEMBER',
            jurisdiction: 'DEMO BOARD',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
      // Outgoing official who filed earlier in 2026 without end_date, then filed an exit F-1 with end_date.
      {
        id: '200002',
        person_id: 'P-102',
        name: 'Taylor Synthetic',
        receipt_date: '2026-03-15T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200002',
        },
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
      {
        id: '200009',
        person_id: 'P-102',
        name: 'Taylor Synthetic',
        receipt_date: '2026-10-05T00:00:00.000',
        period_start: '2026-01-01T00:00:00.000',
        period_end: '2026-09-30T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200009',
        },
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: '',
            start_date: '2022-01-01',
            end_date: '2026-09-30',
          },
        ]),
      },
      // Late historical 2023 filing received in 2026: MUST be rejected by period_end window!
      {
        id: '200003',
        person_id: 'P-103',
        name: 'Jordan Historical',
        receipt_date: '2026-11-12T00:00:00.000',
        period_start: '2023-01-01T00:00:00.000',
        period_end: '2023-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200003',
        },
        offices: JSON.stringify([
          {
            office: 'COUNTY SHERIFF',
            jurisdiction: 'SAMPLE CO',
            position: '',
            start_date: '2020-01-01',
            end_date: '',
          },
        ]),
      },
      // Professional staff & charter review commissioner: MUST be excluded!
      {
        id: '200004',
        person_id: 'P-104',
        name: 'Casey Staffer',
        receipt_date: '2026-04-02T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'PROFESSIONAL STAFF',
            jurisdiction: 'GOVERNOR, OFFICE OF',
            position: '',
            start_date: '2024-01-01',
            end_date: '',
          },
          {
            office: 'COUNTY CHARTER REVIEW COMMISSIONER',
            jurisdiction: 'SAMPLE CO',
            position: 'District 1',
            start_date: '2025-01-01',
            end_date: '',
          },
        ]),
      },
      // Sitting county commissioner + school director with expired appointment after period_end (dropped).
      {
        id: '200005',
        person_id: 'P-105',
        name: 'Riley Placeholder',
        receipt_date: '2026-04-12T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: { url: 'https://untrusted.example.test/bad' },
        offices: JSON.stringify([
          {
            office: 'COUNTY COMMISSIONER',
            jurisdiction: 'SAMPLE CO',
            position: 'Commissioner District No. 3',
            start_date: '2023-01-01',
            end_date: '',
            appointed_until: '2024-12-31',
          },
          {
            office: 'SCHOOL DIRECTOR',
            jurisdiction: 'MAPLETON SD 403',
            position: 'School Director Position 1',
            start_date: '2025-06-01',
            end_date: '',
            appointed_until: '2026-06-30',
          },
        ]),
      },
    ];

    const parsed = parseWaPdcOfficials(sample, { readOn: TODAY });
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedConflicts).toBe(0);
    expect(parsed?.rows).toHaveLength(2);

    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toContain('123 Private Home Rd');
    expect(serialized).not.toContain('98001');

    expect(parsed?.rows[0]).toMatchObject({
      directory: WA_PDC_OFFICIALS.key,
      unit: { state: 'WA', name: 'Fixtureville', kind: 'city', county: null },
      officeTitle: 'City Council Member',
      bodyName: 'City Council',
      seat: 'Position 2',
      holder: { full: 'Morgan Example', first: 'Morgan', last: 'Example' },
      termStart: '2024-01-01',
      termEnd: null,
      sourceUrl: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200001',
      asOf: '2026-04-10',
    });
    expect(parsed?.rows[1]).toMatchObject({
      unit: { state: 'WA', name: 'Sample', kind: 'county', county: null },
      officeTitle: 'County Commissioner',
      seat: 'District 3',
      holder: { full: 'Riley Placeholder' },
      // Untrusted URL falls back to the vetted dataset page.
      sourceUrl: WA_PDC_F1_SOURCE_PAGE,
    });
  });

  it('resolves unambiguous single-seat handovers and drops ambiguous conflicts', () => {
    const sample = [
      // Handover: Avery filed for 2025, Alex started 2026-01-01 (after Avery's period_end 2025-12-31).
      {
        id: '300001',
        person_id: 'P-201',
        name: 'Avery Outgoing',
        receipt_date: '2026-04-01T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF HANDOVER',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
      {
        id: '300002',
        person_id: 'P-202',
        name: 'Alex Incoming',
        receipt_date: '2026-01-12T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF HANDOVER',
            position: '',
            start_date: '2026-01-01',
            end_date: '',
          },
        ]),
      },
      // Ambiguous conflict: both claim Position 4 with overlapping 2025 periods and no handover.
      {
        id: '300003',
        person_id: 'P-203',
        name: 'Quinn First',
        receipt_date: '2026-04-03T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF CONFLICT',
            position: 'City Council Member Position 4',
            start_date: '2024-01-01',
            end_date: '',
          },
        ]),
      },
      {
        id: '300004',
        person_id: 'P-204',
        name: 'Drew Second',
        receipt_date: '2026-04-04T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF CONFLICT',
            position: 'City Council Member Position 4',
            start_date: '2024-01-01',
            end_date: '',
          },
        ]),
      },
    ];

    const parsed = parseWaPdcOfficials(sample, { readOn: TODAY });
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedConflicts).toBe(3);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Handover', 'Mayor', 'Alex Incoming'],
    ]);
  });
});

describe('normalizeWaPdcName & person key joining', () => {
  it('turns surname-first WA PDC names only when proven by the campaign register or explicit comma', () => {
    expect(extractBallotName('ALDERMAN DOROTHY E "Dee" (Dee Alderman)')).toBe('Dee Alderman');
    expect(extractBallotName('KITTY EXAMPLE (Kitty (M.) Example)')).toBe('Kitty Example');
    expect(extractBallotName('Jordan (Jordy) Example')).toBeNull();

    // Proven by campaign register ballot name in parentheses (3-token LAST FIRST M).
    const turned3 = normalizeWaPdcName('ALDERMAN DOROTHY E', [
      'ALDERMAN DOROTHY E "Dee" (Dee Alderman)',
    ]);
    expect(turned3).toEqual({
      name: 'Dorothy E Alderman',
      turned: true,
      oldNameKey: 'alderman e',
      newNameKey: 'dorothy alderman',
    });

    // Proven by campaign register ballot name (2-token LAST FIRST without middle initial).
    const turned2 = normalizeWaPdcName('GARZA ELENA', ['GARZA ELENA (Elena Garza)']);
    expect(turned2).toEqual({
      name: 'Elena Garza',
      turned: true,
      oldNameKey: 'garza elena',
      newNameKey: 'elena garza',
    });

    // Multi-word surname proven by ballot name.
    const turnedMulti = normalizeWaPdcName('ST. CLAIR QUINN N', [
      'ST. CLAIR QUINN N (Quinn St. Clair)',
    ]);
    expect(turnedMulti).toEqual({
      name: 'Quinn N St. Clair',
      turned: true,
      oldNameKey: 'st n',
      newNameKey: 'quinn st clair',
    });

    // Explicit non-suffix comma is always reordered, while suffix comma stays first-last.
    expect(normalizeWaPdcName('BRENNER, ALBERT W.')).toEqual({
      name: 'Albert W. Brenner',
      turned: true,
      oldNameKey: 'brenner w',
      newNameKey: 'albert brenner',
    });
    expect(normalizeWaPdcName('Robert H. Sample, Jr. (Rob Sample)')).toEqual({
      name: 'Robert H. Sample, Jr.',
      turned: false,
      oldNameKey: 'robert sample',
      newNameKey: 'robert sample',
    });

    // Already first-last with nested parens is never flipped.
    expect(normalizeWaPdcName('KITTY EXAMPLE (Kitty (M.) Example)')).toEqual({
      name: 'Kitty Example',
      turned: false,
      oldNameKey: 'kitty example',
      newNameKey: 'kitty example',
    });

    // Legacy ALL-CAPS reversed sort key in parens must NEVER flip a First-Last name backwards.
    expect(extractBallotName('Erik Example (EXAMPLE ERIK)')).toBeNull();
    expect(
      normalizeWaPdcName('Erik Example', ['Erik Example (EXAMPLE ERIK)', 'Erik Example']),
    ).toEqual({
      name: 'Erik Example',
      turned: false,
      oldNameKey: 'erik example',
      newNameKey: 'erik example',
    });
    expect(
      normalizeWaPdcName('Lydia Hyphen-Example', [
        'Lydia Hyphen-Example (HYPHEN-EXAMPLE LYDIA)',
        'Lydia Hyphen-Example',
      ]),
    ).toEqual({
      name: 'Lydia Hyphen-Example',
      turned: false,
      oldNameKey: 'lydia hyphen example',
      newNameKey: 'lydia hyphen example',
    });

    // Stray typo comma inside an already First-Last name proven by ballot name is stripped, not inverted.
    expect(normalizeWaPdcName('Paul F, Sample', ['Paul F, Sample (Paul Sample)'])).toEqual({
      name: 'Paul F Sample',
      turned: false,
      oldNameKey: 'paul sample',
      newNameKey: 'paul sample',
    });

    // Mixed-ALL-CAPS reversed name normalizes individual ALL-CAPS tokens to title case.
    expect(
      normalizeWaPdcName('SAMPLE SUSAN Marie', ['SAMPLE SUSAN Marie (Susan M. Sample)']),
    ).toEqual({
      name: 'Susan Marie Sample',
      turned: true,
      oldNameKey: 'sample marie',
      newNameKey: 'susan sample',
    });

    // Comma-less name without register proof is never guessed by shape alone.
    expect(normalizeWaPdcName('WILSON MELANIE D')).toEqual({
      name: 'WILSON MELANIE D',
      turned: false,
      oldNameKey: 'wilson d',
      newNameKey: 'wilson d',
    });

    // Ambiguous identical first/last token is never flipped.
    expect(normalizeWaPdcName('MORGAN MORGAN', ['MORGAN MORGAN (Morgan Morgan)'])).toEqual({
      name: 'MORGAN MORGAN',
      turned: false,
      oldNameKey: 'morgan morgan',
      newNameKey: 'morgan morgan',
    });

    // Old-to-new person key join preserves stable roster keys per office.
    expect(
      joinWaPdcPersonKeys('wa-fixtureville-city-council-position-2', [
        {
          personId: 'P-701',
          oldName: 'ALDERMAN DOROTHY E',
          newName: 'Dorothy E Alderman',
          oldNameKey: 'alderman e',
          newNameKey: 'dorothy alderman',
        },
      ]),
    ).toEqual([
      {
        personId: 'P-701',
        oldName: 'ALDERMAN DOROTHY E',
        newName: 'Dorothy E Alderman',
        oldNameKey: 'alderman e',
        newNameKey: 'dorothy alderman',
        oldPersonKey: 'roster:wa-fixtureville-city-council-position-2:alderman e',
        newPersonKey: 'roster:wa-fixtureville-city-council-position-2:dorothy alderman',
      },
    ]);
  });
});

describe('parseWaPdcOfficials with campaign summary winners and guards', () => {
  it('joins F-1 with 3h9x-7bvm for name order, last elected year, 2021 6-year winners, resignation guards, position dedup and zero PII', () => {
    const f1Rows = [
      // 1. Sitting F-1 council member with reversed name & missing position, enriched by 3h9x-7bvm.
      {
        id: '500001',
        person_id: 'P-501',
        name: 'ALDERMAN DOROTHY E',
        receipt_date: '2026-04-10T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#500001',
        },
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: '',
            start_date: '2024-01-01',
            end_date: '',
          },
        ]),
      },
      // 2. Resigned 2023 winner who filed a 2025 exit F-1 with end_date (out of active sitting window).
      {
        id: '500002',
        person_id: 'P-502',
        name: 'Jordan Resigned',
        receipt_date: '2025-07-15T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-06-30T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'FIRE COMMISSIONER',
            jurisdiction: 'SAMPLE FIRE PROT DIST 01',
            position: 'Fire Commissioner Position 2',
            start_date: '2024-01-01',
            end_date: '2025-06-30',
          },
        ]),
      },
      // 3. Sitting F-1 appointed replacement on Position 3 who supersedes older 2023 winner.
      {
        id: '500003',
        person_id: 'P-503',
        name: 'Casey Appointed',
        receipt_date: '2026-04-12T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: 'City Council Member Pos. 03',
            start_date: '2025-05-01',
            end_date: '',
          },
        ]),
      },
      // 4. Outgoing mayor on F-1 (2025 period_end) superseded by unambiguous 2025 election handover.
      {
        id: '500004',
        person_id: 'P-504',
        name: 'Devon Outgoing',
        receipt_date: '2026-04-01T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF HANDOVER',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
    ];

    const summaryRows = [
      // Matches P-501: proves reversed name AND enriches seat + last elected year + termEnd.
      {
        id: 'ca-2023-101',
        person_id: 'P-501',
        filer_name: 'ALDERMAN DOROTHY E "Dee" (Dee Alderman)',
        office: 'CITY COUNCIL MEMBER',
        jurisdiction: 'CITY OF FIXTUREVILLE',
        jurisdiction_type: 'Local',
        position: 'Pos. 02',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
        url: 'https://my.pdc.wa.gov/public/registrations/registration?registration_id=101',
        updated_at: '2024-01-05T00:00:00.000',
        committee_address: '999 Private Ave',
        committee_email: 'secret@example.test',
        candidate_committee_phone: '555-0100',
      },
      // 2021 winner of a 6-year Fire Commissioner seat (not in F-1) -> MUST be seated through 2027-12-31!
      {
        id: 'ca-2021-102',
        person_id: 'P-601',
        filer_name: 'GARZA ELENA (Elena Garza)',
        office: 'FIRE COMMISSIONER',
        jurisdiction: 'SAMPLE FIRE PROT DIST 01',
        jurisdiction_type: 'Local',
        position: '1',
        election_year: '2021',
        election_date: '2021-11-02T00:00:00.000',
        general_election_status: 'Won Unopposed',
        candidate_committee_status: 'Candidate declared',
        url: 'https://my.pdc.wa.gov/public/registrations/registration?registration_id=102',
        updated_at: '2022-01-03T00:00:00.000',
      },
      // Duplicate older 2021 spelling vs newer 2025 winner for Position 4 -> only 2025 winner emitted!
      {
        id: 'ca-2021-103',
        person_id: 'P-602',
        filer_name: 'Older Winner',
        office: 'FIRE COMMISSIONER',
        jurisdiction: 'SAMPLE FIRE PROT DIST 01',
        jurisdiction_type: 'Local',
        position: 'FIRE COMMISSIONER Position 4',
        election_year: '2021',
        election_date: '2021-11-02T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      {
        id: 'ca-2025-104',
        person_id: 'P-603',
        filer_name: 'Newer Winner',
        office: 'FIRE COMMISSIONER',
        jurisdiction: 'SAMPLE FIRE PROT DIST 01',
        jurisdiction_type: 'Local',
        position: '04',
        election_year: '2025',
        election_date: '2025-11-04T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Resigned winner P-502 (has exit F-1 with end_date 2025-06-30) -> MUST NOT be seated!
      {
        id: 'ca-2023-105',
        person_id: 'P-502',
        filer_name: 'Jordan Resigned',
        office: 'FIRE COMMISSIONER',
        jurisdiction: 'SAMPLE FIRE PROT DIST 01',
        jurisdiction_type: 'Local',
        position: '2',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Older 2023 winner on Position 3 where Casey Appointed is sitting in F-1 -> Casey MUST win!
      {
        id: 'ca-2023-106',
        person_id: 'P-604',
        filer_name: 'Former Councilperson',
        office: 'CITY COUNCIL MEMBER',
        jurisdiction: 'CITY OF FIXTUREVILLE',
        jurisdiction_type: 'Local',
        position: 'Seat 3',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // 2025 Mayor handover strictly after Devon Outgoing's 2025-12-31 F-1 period_end -> Robin Incoming wins!
      {
        id: 'ca-2025-107',
        person_id: 'P-605',
        filer_name: 'Robin Incoming',
        office: 'MAYOR',
        jurisdiction: 'CITY OF HANDOVER',
        jurisdiction_type: 'Local',
        position: '',
        election_year: '2025',
        election_date: '2025-11-04T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // 2020 6-year PUD winner (term ends 2026-12-31) -> in term on 2026-12-21, expired on 2027-01-01!
      {
        id: 'ca-2020-108',
        person_id: 'P-606',
        filer_name: 'Pat Utility',
        office: 'PUBLIC UTILITY COMMISSIONER',
        jurisdiction: 'SAMPLE CO PUD 1',
        jurisdiction_type: 'Local',
        position: '3',
        election_year: '2020',
        election_date: '2020-11-03T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // 2020 4-year City Council winner (expired 2024-12-31, >1 year old) -> MUST NOT be seated!
      {
        id: 'ca-2020-109',
        person_id: 'P-607',
        filer_name: 'Expired Fouryear',
        office: 'CITY COUNCIL MEMBER',
        jurisdiction: 'CITY OF FIXTUREVILLE',
        jurisdiction_type: 'Local',
        position: '5',
        election_year: '2020',
        election_date: '2020-11-03T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // 2026 regular-term winner (starts 2027-01-01) -> held on 2026-12-21!
      {
        id: 'ca-2026-110',
        person_id: 'P-608',
        filer_name: 'Future Winner',
        office: 'COUNTY SHERIFF',
        jurisdiction: 'SAMPLE CO',
        jurisdiction_type: 'Local',
        position: '',
        election_year: '2026',
        election_date: '2026-11-03T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
    ];

    const parsed = parseWaPdcOfficials(f1Rows, { readOn: TODAY, summaryRows });
    expect(parsed).not.toBeNull();

    // Zero PII leaks anywhere in output.
    const serialized = JSON.stringify(parsed?.rows);
    expect(looksPersonal(serialized)).toBe(false);
    expect(serialized).not.toContain('999 Private Ave');
    expect(serialized).not.toContain('secret@example.test');
    expect(serialized).not.toContain('555-0100');

    // Recorded key change for reversed F-1 person P-501.
    expect(parsed?.keyChanges).toEqual([
      {
        personId: 'P-501',
        oldName: 'ALDERMAN DOROTHY E',
        newName: 'Dorothy E Alderman',
        oldNameKey: 'alderman e',
        newNameKey: 'dorothy alderman',
      },
    ]);

    expect(
      parsed?.rows.map((r) => ({
        unit: r.unit.name,
        office: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
        termStart: r.termStart,
        termEnd: r.termEnd,
        termYears: r.termYears,
        electionYears: r.electionYears,
      })),
    ).toEqual([
      {
        unit: 'Fixtureville',
        office: 'City Council Member',
        seat: 'Position 2',
        holder: 'Dorothy E Alderman',
        termStart: '2024-01-01',
        termEnd: '2027-12-31',
        termYears: 4,
        electionYears: [2023],
      },
      {
        unit: 'Fixtureville',
        office: 'City Council Member',
        seat: 'Position 3',
        holder: 'Casey Appointed',
        termStart: '2025-05-01',
        termEnd: null,
        termYears: null,
        electionYears: [],
      },
      {
        unit: 'Handover',
        office: 'Mayor',
        seat: null,
        holder: 'Robin Incoming',
        termStart: '2026-01-01',
        termEnd: '2029-12-31',
        termYears: 4,
        electionYears: [2025],
      },
      {
        unit: 'Sample Co PUD 1',
        office: 'Public Utility Commissioner',
        seat: 'Position 3',
        holder: 'Pat Utility',
        termStart: '2021-01-01',
        termEnd: '2026-12-31',
        termYears: 6,
        electionYears: [2020],
      },
      {
        unit: 'Sample Fire Prot Dist 01',
        office: 'Fire Commissioner',
        seat: 'Position 1',
        holder: 'Elena Garza',
        termStart: '2022-01-01',
        termEnd: '2027-12-31',
        termYears: 6,
        electionYears: [2021],
      },
      {
        unit: 'Sample Fire Prot Dist 01',
        office: 'Fire Commissioner',
        seat: 'Position 4',
        holder: 'Newer Winner',
        termStart: '2026-01-01',
        termEnd: '2031-12-31',
        termYears: 6,
        electionYears: [2025],
      },
    ]);

    // On 2027-01-01, the 2020 PUD winner (term ended 2026-12-31) stays within the one-year reader
    // floor so stage 9 marks and holds it, while the 2026 Sheriff winner takes office.
    const nextYear = parseWaPdcOfficials([], { readOn: '2027-01-01', summaryRows });
    const nextNames = nextYear?.rows.map((r) => r.holder?.full);
    expect(nextNames).toContain('Pat Utility');
    expect(nextNames).not.toContain('Expired Fouryear');
    expect(nextNames).toContain('Future Winner');
    expect(nextNames).toContain('Elena Garza');
  });

  it('prevents re-seating a winner whose later active F-1 omits that office', () => {
    const f1Rows = [
      {
        id: '600001',
        person_id: 'P-610',
        name: 'Taylor Movedup',
        receipt_date: '2026-04-10T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: '',
            start_date: '2025-01-01',
            end_date: '',
          },
        ]),
      },
    ];
    const summaryRows = [
      {
        id: 'ca-2023-610',
        person_id: 'P-610',
        filer_name: 'Taylor Movedup',
        office: 'CITY COUNCIL MEMBER',
        jurisdiction: 'CITY OF FIXTUREVILLE',
        jurisdiction_type: 'Local',
        position: '1',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
    ];
    const parsed = parseWaPdcOfficials(f1Rows, { readOn: TODAY, summaryRows });
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Mayor', 'Taylor Movedup'],
    ]);
  });
});

describe('readWaPdcOfficials', () => {
  it('fetches both F-1 and 3h9x-7bvm via SoQL with zero contact columns and returns clean rows', async () => {
    const bucket = createMemoryBucket();
    const f1Url = waPdcOfficialsUrl(TODAY, 0);
    const summaryUrl = waPdcSummaryLocalCandidatesUrl(TODAY, 0, WA_PDC_PAGE_ROWS);
    for (const forbidden of WA_PDC_SUMMARY_CONTACT_COLUMNS) {
      expect(decodeURIComponent(summaryUrl)).not.toContain(forbidden);
    }

    const f1Payload = JSON.stringify([
      {
        id: '400001',
        person_id: 'P-301',
        name: 'EXAMPLE SAM A',
        receipt_date: '2026-04-14T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#400001',
        },
        offices: JSON.stringify([
          {
            office: 'FIRE COMMISSIONER',
            jurisdiction: 'SAMPLE FIRE PROT DIST 01',
            position: 'Fire Commissioner Position 1',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
    ]);
    const summaryPayload = JSON.stringify([
      {
        id: 'ca-2021-301',
        person_id: 'P-301',
        filer_name: 'EXAMPLE SAM A (Sam Example)',
        office: 'FIRE COMMISSIONER',
        jurisdiction: 'SAMPLE FIRE PROT DIST 01',
        jurisdiction_type: 'Local',
        position: '1',
        election_year: '2021',
        election_date: '2021-11-02T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      {
        id: 'ca-2023-302',
        person_id: 'P-302',
        filer_name: 'Alex Portmember',
        office: 'PORT COMMISSIONER',
        jurisdiction: 'PORT OF CEDAR BAY',
        jurisdiction_type: 'Local',
        position: '2',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won Unopposed',
        candidate_committee_status: 'Candidate declared',
      },
    ]);
    const fetcher = fakeFetcher(bucket, {
      [f1Url]: { body: Buffer.from(f1Payload, 'utf8'), contentType: 'application/json' },
      [summaryUrl]: { body: Buffer.from(summaryPayload, 'utf8'), contentType: 'application/json' },
    });
    const read = await readWaPdcOfficials(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [f1Url, 'api', 'WA'],
      [summaryUrl, 'api', 'WA'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: WA_PDC_OFFICIALS.key,
      counts: { documents: 2, rows: 2, holders: 2, droppedContact: 0, unread: 0 },
    });
    if (read.kind === 'ok') {
      expect(
        read.rows.map((r) => [
          r.unit.name,
          r.seat,
          r.holder?.full,
          r.electionYears,
          r.termEnd,
          r.termYears,
        ]),
      ).toEqual([
        ['Port of Cedar Bay', 'Position 2', 'Alex Portmember', [2023], null, null],
        ['Sample Fire Prot Dist 01', 'Position 1', 'Sam A Example', [2021], '2027-12-31', 6],
      ]);
      expect(read.rows[0]?.sourceUrl).toBe(WA_PDC_SUMMARY_SOURCE_PAGE);
      expect(read.personKeyChanges).toEqual([
        {
          personId: 'P-301',
          oldName: 'EXAMPLE SAM A',
          newName: 'Sam A Example',
          oldNameKey: 'example a',
          newNameKey: 'sam example',
        },
      ]);
    }
  });

  it('applies 4-year terms to large countywide ports and park & recreation districts, 6-year terms to metropolitan park districts, and null when unknown', () => {
    expect(waPdcTermYears('PORT COMMISSIONER', 'PORT OF SEATTLE')).toBe(4);
    expect(waPdcTermYears('PORT COMMISSIONER', 'PORT OF TACOMA')).toBe(4);
    expect(waPdcTermYears('PORT COMMISSIONER', 'PORT OF OLYMPIA')).toBe(4);
    expect(waPdcTermYears('PORT COMMISSIONER', 'PORT OF BELLINGHAM')).toBe(4);
    expect(waPdcTermYears('PORT COMMISSIONER', 'PORT OF VANCOUVER')).toBeNull();
    expect(waPdcTermYears('PORT COMMISSIONER', 'PORT OF CEDAR BAY')).toBeNull();
    expect(waPdcTermYears('PORT COMMISSIONER', 'KING CO AIRPORT DIST 01')).toBeNull();

    expect(waPdcTermYears('PARK & RECREATION COMMISSIONER', 'SAMPLE PARK & REC DIST 1')).toBe(4);
    expect(
      waPdcTermYears('PARK & RECREATION COMMISSIONER', 'SAN JUAN ISLAND PARK AND RECREATION DIST'),
    ).toBe(4);
    expect(
      waPdcTermYears(
        'PARK & RECREATION COMMISSIONER',
        'BAINBRIDGE ISLAND METROPOLITAN PARK & RECREATION DIST',
      ),
    ).toBe(6);
    expect(waPdcTermYears('PARK & RECREATION COMMISSIONER', 'METRO PARKS TACOMA')).toBe(6);
    expect(waPdcTermYears('PARK & RECREATION COMMISSIONER', 'SAMPLE PARK DISTRICT 1')).toBeNull();
    expect(
      waPdcTermYears('PARK & RECREATION COMMISSIONER', 'COLUMBIA COUNTY POOL DISTRICT'),
    ).toBeNull();

    const summaryRows = [
      // Port of Seattle 2023 winner -> 4-year term ending 2027-12-31 (never 2029-12-31).
      {
        id: 'ca-2023-seattle-port',
        person_id: 'P-801',
        filer_name: 'Morgan Harbor',
        office: 'PORT COMMISSIONER',
        jurisdiction: 'PORT OF SEATTLE',
        jurisdiction_type: 'Local',
        position: '1',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Port of Seattle 2020 winner -> expired 2024-12-31 (>1 year old), must NOT stand on 2026-12-21.
      {
        id: 'ca-2020-seattle-port',
        person_id: 'P-802',
        filer_name: 'Past Harbor',
        office: 'PORT COMMISSIONER',
        jurisdiction: 'PORT OF SEATTLE',
        jurisdiction_type: 'Local',
        position: '2',
        election_year: '2020',
        election_date: '2020-11-03T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Non-countywide/unknown port 2023 winner -> termEnd null, termYears null.
      {
        id: 'ca-2023-other-port',
        person_id: 'P-803',
        filer_name: 'Taylor Dock',
        office: 'PORT COMMISSIONER',
        jurisdiction: 'PORT OF VANCOUVER',
        jurisdiction_type: 'Local',
        position: '1',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Park & Recreation district 2020 winner -> 4-year term ended 2024-12-31 (>1 year old), must NOT stand.
      {
        id: 'ca-2020-park-rec',
        person_id: 'P-804',
        filer_name: 'Former Parkrec',
        office: 'PARK & RECREATION COMMISSIONER',
        jurisdiction: 'ISLAND PARK & RECREATION DISTRICT',
        jurisdiction_type: 'Local',
        position: '1',
        election_year: '2020',
        election_date: '2020-11-03T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Park & Recreation district 2023 winner -> 4-year term ending 2027-12-31.
      {
        id: 'ca-2023-park-rec',
        person_id: 'P-805',
        filer_name: 'Jordan Trail',
        office: 'PARK & RECREATION COMMISSIONER',
        jurisdiction: 'ISLAND PARK & RECREATION DISTRICT',
        jurisdiction_type: 'Local',
        position: '2',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Metropolitan park district 2021 winner -> 6-year term ending 2027-12-31, still active.
      {
        id: 'ca-2021-metro-park',
        person_id: 'P-806',
        filer_name: 'Casey Metro',
        office: 'PARK & RECREATION COMMISSIONER',
        jurisdiction: 'SI VIEW METROPOLITAN PARK DISTRICT',
        jurisdiction_type: 'Local',
        position: '3',
        election_year: '2021',
        election_date: '2021-11-02T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Unknown park district kind 2023 winner -> termEnd null, termYears null.
      {
        id: 'ca-2023-unknown-park',
        person_id: 'P-807',
        filer_name: 'Riley Meadow',
        office: 'PARK & RECREATION COMMISSIONER',
        jurisdiction: 'SAMPLE PARK DISTRICT 1',
        jurisdiction_type: 'Local',
        position: '1',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
    ];

    const parsed = parseWaPdcOfficials([], { readOn: TODAY, summaryRows });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => ({
        unit: r.unit.name,
        holder: r.holder?.full,
        termEnd: r.termEnd,
        termYears: r.termYears,
      })),
    ).toEqual([
      {
        unit: 'Island Park & Recreation District',
        holder: 'Jordan Trail',
        termEnd: '2027-12-31',
        termYears: 4,
      },
      {
        unit: 'Port of Seattle',
        holder: 'Morgan Harbor',
        termEnd: '2027-12-31',
        termYears: 4,
      },
      {
        unit: 'Port of Vancouver',
        holder: 'Taylor Dock',
        termEnd: null,
        termYears: null,
      },
      {
        unit: 'Sample Park District 1',
        holder: 'Riley Meadow',
        termEnd: null,
        termYears: null,
      },
      {
        unit: 'Si View Metropolitan Park District',
        holder: 'Casey Metro',
        termEnd: '2027-12-31',
        termYears: 6,
      },
    ]);
  });
  it('deduplicates District N vs Position N spellings, multi-election unseated F-1 incumbents, and board seat switches', () => {
    const f1Rows = [
      // F-1 reports District 2 while 3h9x-7bvm reports bare "2" (Position 2).
      {
        id: '700001',
        person_id: 'P-901',
        name: 'Avery District',
        receipt_date: '2026-04-10T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: 'District 2',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
      // F-1 leaves position blank for an incumbent re-elected to Position 3 in 2021 and 2025.
      {
        id: '700002',
        person_id: 'P-902',
        name: 'Robin Reelect',
        receipt_date: '2026-04-11T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'PORT COMMISSIONER',
            jurisdiction: 'PORT OF SEATTLE',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
    ];
    const summaryRows = [
      {
        id: 'ca-2025-901',
        person_id: 'P-901',
        filer_name: 'Avery District',
        office: 'CITY COUNCIL MEMBER',
        jurisdiction: 'CITY OF FIXTUREVILLE',
        jurisdiction_type: 'Local',
        position: '2',
        election_year: '2025',
        election_date: '2025-11-04T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      {
        id: 'ca-2023-902',
        person_id: 'P-902',
        filer_name: 'Robin Reelect',
        office: 'PORT COMMISSIONER',
        jurisdiction: 'PORT OF SEATTLE',
        jurisdiction_type: 'Local',
        position: '3',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      {
        id: 'ca-2025-902',
        person_id: 'P-902',
        filer_name: 'Robin Reelect',
        office: 'PORT COMMISSIONER',
        jurisdiction: 'PORT OF SEATTLE',
        jurisdiction_type: 'Local',
        position: '3',
        election_year: '2025',
        election_date: '2025-11-04T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      // Same person won Position 5 in 2023 then switched to Position 4 in 2025 -> emit ONLY Position 4.
      {
        id: 'ca-2023-903',
        person_id: 'P-903',
        filer_name: 'Jamie Switcher',
        office: 'CITY COUNCIL MEMBER',
        jurisdiction: 'CITY OF FIXTUREVILLE',
        jurisdiction_type: 'Local',
        position: '5',
        election_year: '2023',
        election_date: '2023-11-07T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
      {
        id: 'ca-2025-903',
        person_id: 'P-903',
        filer_name: 'Jamie Switcher',
        office: 'CITY COUNCIL MEMBER',
        jurisdiction: 'CITY OF FIXTUREVILLE',
        jurisdiction_type: 'Local',
        position: '4',
        election_year: '2025',
        election_date: '2025-11-04T00:00:00.000',
        general_election_status: 'Won General',
        candidate_committee_status: 'Candidate declared',
      },
    ];

    const parsed = parseWaPdcOfficials(f1Rows, { readOn: TODAY, summaryRows });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => ({
        unit: r.unit.name,
        seat: r.seat,
        holder: r.holder?.full,
        electionYears: r.electionYears,
        termEnd: r.termEnd,
      })),
    ).toEqual([
      {
        unit: 'Fixtureville',
        seat: 'District 2',
        holder: 'Avery District',
        electionYears: [2025],
        termEnd: '2029-12-31',
      },
      {
        unit: 'Fixtureville',
        seat: 'Position 4',
        holder: 'Jamie Switcher',
        electionYears: [2025],
        termEnd: '2029-12-31',
      },
      {
        unit: 'Port of Seattle',
        seat: 'Position 3',
        holder: 'Robin Reelect',
        electionYears: [2025],
        termEnd: '2029-12-31',
      },
    ]);
  });
});
